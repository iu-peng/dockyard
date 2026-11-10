use crate::models::ScriptEntry;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

// Keep the same precedence as scanner::package_manager, which is private.
fn package_manager(directory: &Path, manifest: &serde_json::Value) -> &'static str {
    if let Some(field) = manifest.get("packageManager").and_then(|value| value.as_str()) {
        match field.split('@').next().unwrap_or_default() {
            "pnpm" => return "pnpm",
            "npm" => return "npm",
            "yarn" => return "yarn",
            "bun" => return "bun",
            _ => {}
        }
    }
    if directory.join("pnpm-lock.yaml").exists() {
        "pnpm"
    } else if directory.join("bun.lockb").exists() || directory.join("bun.lock").exists() {
        "bun"
    } else if directory.join("yarn.lock").exists() {
        "yarn"
    } else {
        "npm"
    }
}

// Commands run through the existing POSIX shell. Preserve every name as one literal argument.
fn quote_script_name(name: &str) -> String {
    if !name.is_empty()
        && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_:-./".contains(&byte))
    {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "'\\''"))
    }
}

/// Read every string-valued package.json script, without requiring dev or node_modules.
/// A missing package.json or scripts field yields an empty list for manual/non-Node projects.
pub fn list_scripts(project_path: &Path) -> Result<Vec<ScriptEntry>, String> {
    let path = project_path.join("package.json");
    let content = match fs::read_to_string(&path) {
        Ok(content) => content,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("读取 {} 失败: {error}", path.display())),
    };
    let manifest: serde_json::Value = serde_json::from_str(&content)
        .map_err(|error| format!("解析 {} 失败: {error}", path.display()))?;
    let Some(scripts) = manifest.get("scripts") else {
        return Ok(Vec::new());
    };
    let scripts = scripts.as_object().ok_or_else(|| "package.json scripts 必须是对象。".to_string())?;
    let manager = package_manager(project_path, &manifest);
    let mut entries = Vec::new();
    for (name, command) in scripts {
        let command = command.as_str()
            .ok_or_else(|| format!("package.json script {name:?} 必须是字符串。"))?;
        entries.push(ScriptEntry {
            name: name.clone(),
            command: command.to_string(),
            run_command: format!("{manager} run {}", quote_script_name(name)),
        });
    }
    entries.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_all_scripts_without_dev_or_dependencies_and_does_not_write() {
        let directory = tempfile::tempdir().unwrap();
        let manifest = r#"{"scripts":{"build":"vite build","test:unit":"vitest","empty":"","多词 命令":"echo hello\necho world"}}"#;
        let path = directory.path().join("package.json");
        fs::write(&path, manifest).unwrap();
        let scripts = list_scripts(directory.path()).unwrap();
        assert_eq!(scripts.len(), 4);
        assert_eq!(scripts[0].name, "build");
        assert_eq!(scripts[0].run_command, "npm run build");
        assert_eq!(scripts[1].command, "");
        assert_eq!(scripts[3].command, "echo hello\necho world");
        assert_eq!(scripts[3].run_command, "npm run '多词 命令'");
        assert_eq!(fs::read_to_string(path).unwrap(), manifest);
        assert!(!directory.path().join("node_modules").exists());
        let json = serde_json::to_value(&scripts[0]).unwrap();
        assert_eq!(json["runCommand"], "npm run build");
    }

    #[test]
    fn missing_and_invalid_manifests_are_distinguished() {
        let directory = tempfile::tempdir().unwrap();
        assert!(list_scripts(directory.path()).unwrap().is_empty());
        for manifest in ["{}", r#"{"name":"manual"}"#, r#"{"scripts":{}}"#] {
            fs::write(directory.path().join("package.json"), manifest).unwrap();
            assert!(list_scripts(directory.path()).unwrap().is_empty());
        }
        for manifest in ["{", r#"{"scripts":[]}"#, r#"{"scripts":{"test":false}}"#] {
            fs::write(directory.path().join("package.json"), manifest).unwrap();
            assert!(list_scripts(directory.path()).is_err());
        }
    }

    #[test]
    fn detects_all_managers_with_scanner_precedence() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path();
        for (lock, manager) in [("yarn.lock", "yarn"), ("bun.lock", "bun"), ("pnpm-lock.yaml", "pnpm")] {
            fs::write(path.join(lock), "").unwrap();
            fs::write(path.join("package.json"), r#"{"scripts":{"test":"test"}}"#).unwrap();
            assert_eq!(list_scripts(path).unwrap()[0].run_command, format!("{manager} run test"));
        }
        for manager in ["npm", "pnpm", "yarn", "bun"] {
            fs::write(path.join("package.json"), format!(r#"{{"packageManager":"{manager}@1.0","scripts":{{"test":"test"}}}}"#)).unwrap();
            assert_eq!(list_scripts(path).unwrap()[0].run_command, format!("{manager} run test"));
        }
        let directory = tempfile::tempdir().unwrap();
        fs::write(directory.path().join("bun.lockb"), "").unwrap();
        fs::write(directory.path().join("package.json"), r#"{"packageManager":"unknown@1","scripts":{"test":"test"}}"#).unwrap();
        assert_eq!(list_scripts(directory.path()).unwrap()[0].run_command, "bun run test");
    }

    #[cfg(unix)]
    #[test]
    fn script_names_survive_shell_parsing_as_one_literal_argument() {
        for name in ["dev", "build:prod", "a b", "a'b", "$(printf INJECTED)", "`printf INJECTED`", "x; printf INJECTED", "line\nbreak", "", "中文", "a\"$HOME\\b"] {
            let output = std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg(format!("set -- {}; test \"$#\" -eq 1 && printf '%s' \"$1\"", quote_script_name(name)))
                .output().unwrap();
            assert!(output.status.success(), "{name:?}");
            assert_eq!(String::from_utf8(output.stdout).unwrap(), name);
        }
    }
}
