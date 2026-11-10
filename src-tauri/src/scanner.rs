use crate::db::{self, AutoProject};
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};

pub enum Detection {
    Candidate(AutoProject),
    Invalid(String),
}

fn package_manager(directory: &Path, manifest: &serde_json::Value) -> String {
    if let Some(field) = manifest.get("packageManager").and_then(|value| value.as_str()) {
        let name = field.split('@').next().unwrap_or_default();
        if matches!(name, "pnpm" | "npm" | "yarn" | "bun") {
            return name.to_string();
        }
    }
    if directory.join("pnpm-lock.yaml").exists() {
        return "pnpm".to_string();
    }
    if directory.join("bun.lockb").exists() || directory.join("bun.lock").exists() {
        return "bun".to_string();
    }
    if directory.join("yarn.lock").exists() {
        return "yarn".to_string();
    }
    "npm".to_string()
}

fn dev_command(manager: &str) -> String {
    match manager {
        "pnpm" => "pnpm dev",
        "yarn" => "yarn dev",
        "bun" => "bun run dev",
        _ => "npm run dev",
    }
    .to_string()
}

fn node_modules_ready(directory: &Path) -> bool {
    let node_modules = directory.join("node_modules");
    if !node_modules.is_dir() {
        return false;
    }
    match fs::read_dir(&node_modules) {
        Ok(mut entries) => entries.next().is_some(),
        Err(_) => false,
    }
}

fn detect_kind(manifest: &serde_json::Value) -> String {
    let deps = ["dependencies", "devDependencies"].iter().any(|key| {
        manifest
            .get(key)
            .and_then(|value| value.as_object())
            .map(|deps| deps.contains_key("react-native"))
            .unwrap_or(false)
    });
    if deps { "RN" } else { "Web" }.to_string()
}

pub fn detect_project(directory: &Path) -> Detection {
    let normalized = match db::normalize_directory(directory) {
        Ok(normalized) => normalized,
        Err(issue) => return Detection::Invalid(issue),
    };
    let directory = normalized.as_path();
    let manifest_path = directory.join("package.json");
    if !manifest_path.is_file() {
        return Detection::Invalid("缺少 package.json，需要手动配置启动命令".to_string());
    }
    let manifest = match fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|content| serde_json::from_str::<serde_json::Value>(&content).ok())
    {
        Some(manifest) => manifest,
        None => return Detection::Invalid("package.json 无法解析".to_string()),
    };
    let dev_script = manifest
        .get("scripts")
        .and_then(|scripts| scripts.get("dev"))
        .and_then(|dev| dev.as_str())
        .map(str::trim)
        .filter(|dev| !dev.is_empty());
    let Some(dev_script) = dev_script else {
        return Detection::Invalid("package.json 缺少有效的 scripts.dev".to_string());
    };
    let _ = dev_script;

    let manager = package_manager(directory, &manifest);
    let path = db::display_path(directory);
    let name = db::project_folder_name(&path);

    let runnable = node_modules_ready(directory);
    Detection::Candidate(AutoProject {
        name,
        path,
        kind: detect_kind(&manifest),
        command: dev_command(&manager),
        package_manager: manager,
        runnable,
        issue: if runnable {
            None
        } else {
            Some("node_modules 不存在或第一层为空，请安装依赖或手动配置命令".to_string())
        },
    })
}

fn candidates(root: &Path) -> Vec<PathBuf> {
    let mut directories = vec![root.to_path_buf()];
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let path = entry.path();
            // 自动扫描跳过符号链接，避免越出根目录或形成循环。
            if entry
                .file_type()
                .map(|kind| kind.is_dir() && !kind.is_symlink())
                .unwrap_or(false)
            {
                directories.push(path);
            }
        }
    }
    directories
}

pub fn scan_root(conn: &Connection, root: &Path) -> Result<usize, String> {
    if !root.is_dir() {
        return Err(format!("扫描根目录不存在或不是目录: {}", db::display_path(root)));
    }
    let mut found = 0;
    for directory in candidates(root) {
        let normalized = fs::canonicalize(&directory).unwrap_or(directory);
        match detect_project(&normalized) {
            Detection::Candidate(auto) => {
                if db::upsert_auto_project(conn, &auto)? {
                    found += 1;
                }
            }
            Detection::Invalid(_) => {
                let path = db::display_path(&normalized);
                if db::get_project_by_path(conn, &path)?.is_some() {
                    db::mark_auto_project_invalid(conn, &path, "目录不再满足自动扫描条件，可手动配置命令")?;
                }
            }
        }
    }
    Ok(found)
}

pub fn scan_all(conn: &Connection) -> Result<usize, String> {
    let mut found = 0;
    let mut failures = Vec::new();
    for root in db::list_scan_roots(conn)? {
        match scan_root(conn, Path::new(&root)) {
            Ok(count) => found += count,
            Err(error) => failures.push(error),
        }
    }
    if !failures.is_empty() && found == 0 && db::list_project_records(conn)?.is_empty() {
        return Err(format!("扫描失败: {}", failures.join("; ")));
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn setup(directory: &Path) -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        db::add_scan_root(&conn, directory).unwrap();
        conn
    }

    fn write_project(directory: &Path, with_modules: bool) {
        fs::create_dir_all(directory).unwrap();
        fs::write(
            directory.join("package.json"),
            r#"{"name":"demo","scripts":{"dev":"vite"}}"#,
        )
        .unwrap();
        if with_modules {
            fs::create_dir_all(directory.join("node_modules/demo-dep")).unwrap();
        } else {
            fs::create_dir_all(directory.join("node_modules")).unwrap();
        }
    }

    #[test]
    fn detection_uses_canonical_folder_name_instead_of_manifest_name() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().join("folder-name");
        write_project(&directory, true);
        let Detection::Candidate(project) = detect_project(&directory.join("..").join("folder-name")) else {
            panic!("expected detected project");
        };
        assert_eq!(project.name, "folder-name");
        assert_eq!(project.path, db::display_path(&fs::canonicalize(directory).unwrap()));
    }

    #[test]
    fn scans_root_and_first_level_only() {
        let temp = tempfile::tempdir().unwrap();
        write_project(temp.path(), true);
        write_project(&temp.path().join("direct"), true);
        write_project(&temp.path().join("direct/deeper"), true);

        let conn = setup(temp.path());
        let found = scan_root(&conn, temp.path()).unwrap();
        assert_eq!(found, 2);
        let projects = db::list_project_records(&conn).unwrap();
        assert_eq!(projects.len(), 2);
        assert!(projects.iter().all(|project| project.runnable));
    }

    #[test]
    fn empty_node_modules_is_listed_but_not_runnable() {
        let temp = tempfile::tempdir().unwrap();
        write_project(&temp.path().join("empty-modules"), false);
        let conn = setup(temp.path());
        scan_root(&conn, temp.path()).unwrap();
        let canonical = fs::canonicalize(temp.path().join("empty-modules")).unwrap();
        let project = db::get_project_by_path(
            &conn,
            &canonical.to_string_lossy(),
        )
        .unwrap()
        .unwrap();
        assert!(!project.runnable);
        assert!(project.issue.is_some());
    }

    #[test]
    fn manual_command_survives_rescan() {
        let temp = tempfile::tempdir().unwrap();
        write_project(&temp.path().join("manual"), true);
        let conn = setup(temp.path());
        scan_root(&conn, temp.path()).unwrap();
        let project = db::list_project_records(&conn).unwrap().remove(0);
        db::save_manual_command(&conn, &project.id, "nvm use 16\nnpm run dev").unwrap();

        scan_root(&conn, temp.path()).unwrap();
        let after = db::get_project(&conn, &project.id).unwrap().unwrap();
        assert_eq!(after.command, "nvm use 16\nnpm run dev");
        assert!(after.manual);
    }

    #[test]
    fn ignored_path_is_not_rescanned() {
        let temp = tempfile::tempdir().unwrap();
        write_project(&temp.path().join("ignored"), true);
        let conn = setup(temp.path());
        scan_root(&conn, temp.path()).unwrap();
        let project = db::list_project_records(&conn).unwrap().remove(0);
        db::remove_project_mark_ignored(&conn, &project.id).unwrap();

        scan_root(&conn, temp.path()).unwrap();
        assert!(db::list_project_records(&conn).unwrap().is_empty());
        let restored = db::add_manual_project(&conn, &temp.path().join("ignored")).unwrap();
        assert_eq!(restored.id, project.id);
    }

    #[test]
    fn clearing_manual_command_restores_auto_detection() {
        let temp = tempfile::tempdir().unwrap();
        write_project(&temp.path().join("restore"), true);
        let conn = setup(temp.path());
        scan_root(&conn, temp.path()).unwrap();
        let project = db::list_project_records(&conn).unwrap().remove(0);
        db::save_manual_command(&conn, &project.id, "npm run custom").unwrap();
        let restored = db::save_manual_command(&conn, &project.id, "").unwrap();
        assert_eq!(restored.command, "npm run dev");
        assert!(!restored.manual);
        assert!(restored.runnable);
    }
}
