use crate::models::{ClipboardItemDto, IgnoredProjectDto, ProjectRecord, QuickCommand};
use chrono::Local;
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub(crate) struct AutoProject {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub command: String,
    pub package_manager: String,
    pub runnable: bool,
    pub issue: Option<String>,
}

fn db_error(context: &str, error: rusqlite::Error) -> String {
    format!("{context}: {error}")
}

pub(crate) fn now() -> String {
    Local::now().to_rfc3339()
}

pub fn record_project_session_start(conn: &Connection, project_id: &str, project_name: &str) -> Result<(), String> {
    let ts = now();
    let _ = conn.execute(
        "UPDATE project_sessions SET ended_at = ?1 WHERE project_id = ?2 AND ended_at IS NULL",
        params![ts, project_id],
    );
    conn.execute(
        "INSERT INTO project_sessions (id, project_id, project_name, started_at, ended_at) VALUES (?1, ?2, ?3, ?4, NULL)",
        params![Uuid::new_v4().to_string(), project_id, project_name, ts],
    )
    .map_err(|error| db_error("记录项目启动会话失败", error))?;
    Ok(())
}

pub fn record_project_session_end(conn: &Connection, project_id: &str) -> Result<(), String> {
    let ts = now();
    conn.execute(
        "UPDATE project_sessions SET ended_at = ?1 WHERE project_id = ?2 AND ended_at IS NULL",
        params![ts, project_id],
    )
    .map_err(|error| db_error("记录项目停止会话失败", error))?;
    Ok(())
}

pub(crate) fn display_path(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub(crate) fn normalize_directory(path: &Path) -> Result<PathBuf, String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format!("无法访问目录 {}: {error}", display_path(path)))?;
    if !metadata.is_dir() {
        return Err(format!("不是目录: {}", display_path(path)));
    }
    fs::canonicalize(path)
        .map_err(|error| format!("无法规范化目录 {}: {error}", display_path(path)))
}

/// Project paths are normalized when added; derive names without requiring the folder to exist.
pub fn project_folder_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| path.to_string())
}

fn effective_project_name(path: &str, custom_name: Option<String>) -> String {
    custom_name.unwrap_or_else(|| project_folder_name(path))
}

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            custom_name TEXT,
            path TEXT NOT NULL UNIQUE,
            kind TEXT NOT NULL,
            command TEXT NOT NULL,
            package_manager TEXT NOT NULL,
            runnable INTEGER NOT NULL,
            manual INTEGER NOT NULL,
            issue TEXT,
            ignored INTEGER NOT NULL DEFAULT 0,
            updated TEXT NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS project_commands (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id),
            name TEXT NOT NULL CHECK(length(trim(name)) > 0),
            command TEXT NOT NULL CHECK(length(trim(command)) > 0),
            created TEXT NOT NULL,
            UNIQUE(project_id, name)
        );
        CREATE TABLE IF NOT EXISTS scan_roots (
            path TEXT PRIMARY KEY
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS clipboard_items (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            content TEXT NOT NULL,
            source TEXT NOT NULL,
            time TEXT NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            meta TEXT,
            path TEXT,
            image_path TEXT,
            dedup_key TEXT NOT NULL,
            created TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_clipboard_created ON clipboard_items(created DESC);
        CREATE INDEX IF NOT EXISTS idx_clipboard_dedup ON clipboard_items(dedup_key);
        CREATE TABLE IF NOT EXISTS project_sessions (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            project_name TEXT NOT NULL,
            started_at TEXT NOT NULL,
            ended_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_project_sessions_started ON project_sessions(started_at DESC);",
    )
    .map_err(|error| db_error("初始化数据库失败", error))?;
    let has_custom_name = {
        let mut statement = conn.prepare("PRAGMA table_info(projects)")
            .map_err(|error| db_error("读取项目表结构失败", error))?;
        let columns = statement.query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| db_error("读取项目表结构失败", error))?;
        let columns = columns.collect::<Result<Vec<_>, _>>()
            .map_err(|error| db_error("解析项目表结构失败", error))?;
        columns.iter().any(|column| column == "custom_name")
    };
    if !has_custom_name {
        conn.execute("ALTER TABLE projects ADD COLUMN custom_name TEXT", [])
            .map_err(|error| db_error("迁移项目名称失败", error))?;
    }
    let has_pinned = {
        let mut statement = conn.prepare("PRAGMA table_info(projects)")
            .map_err(|error| db_error("读取项目表结构失败", error))?;
        let columns = statement.query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| db_error("读取项目表结构失败", error))?;
        let columns = columns.collect::<Result<Vec<_>, _>>()
            .map_err(|error| db_error("解析项目表结构失败", error))?;
        columns.iter().any(|column| column == "pinned")
    };
    if !has_pinned {
        conn.execute("ALTER TABLE projects ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0", [])
            .map_err(|error| db_error("迁移项目置顶失败", error))?;
    }
    Ok(())
}

fn project_from_row(row: &Row<'_>) -> rusqlite::Result<ProjectRecord> {
    let path: String = row.get(2)?;
    Ok(ProjectRecord {
        id: row.get(0)?,
        name: effective_project_name(&path, row.get(1)?),
        path,
        kind: row.get(3)?,
        command: row.get(4)?,
        package_manager: row.get(5)?,
        runnable: row.get(6)?,
        manual: row.get(7)?,
        issue: row.get(8)?,
        updated: row.get(9)?,
    })
}

pub fn list_project_records(conn: &Connection) -> Result<Vec<ProjectRecord>, String> {
    let mut statement = conn
        .prepare(
            "SELECT id, custom_name, path, kind, command, package_manager,
                    runnable, manual, issue, updated
             FROM projects WHERE ignored = 0
             ORDER BY pinned DESC, updated DESC, name COLLATE NOCASE, id",
        )
        .map_err(|error| db_error("读取项目列表失败", error))?;
    let rows = statement
        .query_map([], project_from_row)
        .map_err(|error| db_error("读取项目列表失败", error))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_error("解析项目列表失败", error))
}

pub fn get_project(conn: &Connection, id: &str) -> Result<Option<ProjectRecord>, String> {
    conn.query_row(
        "SELECT id, custom_name, path, kind, command, package_manager,
                runnable, manual, issue, updated
         FROM projects WHERE id = ?1 AND ignored = 0",
        [id],
        project_from_row,
    )
    .optional()
    .map_err(|error| db_error("读取项目失败", error))
}

pub fn get_project_by_path(
    conn: &Connection,
    path: &str,
) -> Result<Option<ProjectRecord>, String> {
    conn.query_row(
        "SELECT id, custom_name, path, kind, command, package_manager,
                runnable, manual, issue, updated
         FROM projects WHERE path = ?1 AND ignored = 0",
        [path],
        project_from_row,
    )
    .optional()
    .map_err(|error| db_error("按路径读取项目失败", error))
}

/// Returns the persisted override, including for ignored projects.
pub fn get_project_custom_name(conn: &Connection, id: &str) -> Result<Option<String>, String> {
    conn.query_row("SELECT custom_name FROM projects WHERE id = ?1", [id], |row| row.get(0))
        .optional()
        .map(Option::flatten)
        .map_err(|error| db_error("读取自定义项目名称失败", error))
}

/// Whitespace clears the override. Renaming never changes launch configuration or project files.
pub fn rename_project(conn: &Connection, id: &str, name: &str) -> Result<ProjectRecord, String> {
    if name.contains(['\n', '\r', '\0', '\u{0085}', '\u{2028}', '\u{2029}']) {
        return Err("项目名称不能包含换行或空字符。".to_string());
    }
    let name = name.trim();
    if name.chars().count() > 100 {
        return Err("项目名称不能超过 100 个字符。".to_string());
    }
    let custom_name = if name.is_empty() { None } else { Some(name) };
    let changed = conn.execute(
        "UPDATE projects SET custom_name = ?2, updated = ?3 WHERE id = ?1 AND ignored = 0",
        params![id, custom_name, now()],
    ).map_err(|error| db_error("重命名项目失败", error))?;
    if changed == 0 {
        return Err(format!("项目不存在: {id}"));
    }
    get_project(conn, id)?.ok_or_else(|| format!("项目不存在: {id}"))
}

fn require_active_project(conn: &Connection, project_id: &str) -> Result<(), String> {
    get_project(conn, project_id)?
        .ok_or_else(|| format!("项目不存在: {project_id}"))?;
    Ok(())
}

fn quick_command_from_row(row: &Row<'_>) -> rusqlite::Result<QuickCommand> {
    Ok(QuickCommand {
        id: row.get(0)?,
        project_id: row.get(1)?,
        name: row.get(2)?,
        command: row.get(3)?,
    })
}

pub fn list_quick_commands(conn: &Connection, project_id: &str) -> Result<Vec<QuickCommand>, String> {
    require_active_project(conn, project_id)?;
    let mut statement = conn.prepare(
        "SELECT id, project_id, name, command FROM project_commands
         WHERE project_id = ?1 ORDER BY created, id",
    ).map_err(|error| db_error("读取快捷命令失败", error))?;
    let rows = statement.query_map([project_id], quick_command_from_row)
        .map_err(|error| db_error("读取快捷命令失败", error))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_error("解析快捷命令失败", error))
}

/// Returns only commands belonging to this active project.
pub fn get_quick_command(
    conn: &Connection,
    project_id: &str,
    id: &str,
) -> Result<Option<QuickCommand>, String> {
    require_active_project(conn, project_id)?;
    conn.query_row(
        "SELECT id, project_id, name, command FROM project_commands
         WHERE project_id = ?1 AND id = ?2",
        params![project_id, id],
        quick_command_from_row,
    ).optional().map_err(|error| db_error("读取快捷命令失败", error))
}

/// Names are trimmed and unique (case-sensitive) within a project. Commands retain newlines.
pub fn save_quick_command(
    conn: &Connection,
    project_id: &str,
    id: Option<&str>,
    name: &str,
    command: &str,
) -> Result<QuickCommand, String> {
    require_active_project(conn, project_id)?;
    let name = name.trim();
    if name.is_empty() || command.trim().is_empty() {
        return Err("快捷命令名称和命令不能为空。".to_string());
    }
    if name.contains('\0') || command.contains('\0') {
        return Err("快捷命令不能包含空字符。".to_string());
    }
    if let Some(id) = id {
        if get_quick_command(conn, project_id, id)?.is_none() {
            return Err("快捷命令不存在或不属于此项目。".to_string());
        }
    }
    let duplicate: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM project_commands
         WHERE project_id = ?1 AND name = ?2 AND (?3 IS NULL OR id != ?3))",
        params![project_id, name, id],
        |row| row.get(0),
    ).map_err(|error| db_error("检查快捷命令名称失败", error))?;
    if duplicate {
        return Err("此项目已存在同名快捷命令。".to_string());
    }
    let command_record = QuickCommand {
        id: id.map(str::to_string).unwrap_or_else(|| Uuid::new_v4().to_string()),
        project_id: project_id.to_string(),
        name: name.to_string(),
        command: command.to_string(),
    };
    if id.is_some() {
        let changed = conn.execute(
            "UPDATE project_commands SET name = ?3, command = ?4
             WHERE project_id = ?1 AND id = ?2",
            params![project_id, command_record.id, name, command],
        ).map_err(|error| db_error("更新快捷命令失败", error))?;
        if changed == 0 {
            return Err("快捷命令不存在或不属于此项目。".to_string());
        }
    } else {
        conn.execute(
            "INSERT INTO project_commands (id, project_id, name, command, created)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![command_record.id, project_id, name, command, now()],
        ).map_err(|error| db_error("保存快捷命令失败", error))?;
    }
    Ok(command_record)
}

pub fn delete_quick_command(conn: &Connection, project_id: &str, id: &str) -> Result<(), String> {
    require_active_project(conn, project_id)?;
    let changed = conn.execute(
        "DELETE FROM project_commands WHERE project_id = ?1 AND id = ?2",
        params![project_id, id],
    ).map_err(|error| db_error("删除快捷命令失败", error))?;
    if changed == 0 {
        return Err("快捷命令不存在或不属于此项目。".to_string());
    }
    Ok(())
}

fn get_any_project_by_path(
    conn: &Connection,
    path: &str,
) -> Result<Option<ProjectRecord>, String> {
    conn.query_row(
        "SELECT id, custom_name, path, kind, command, package_manager,
                runnable, manual, issue, updated
         FROM projects WHERE path = ?1",
        [path],
        project_from_row,
    )
    .optional()
    .map_err(|error| db_error("按路径读取项目失败", error))
}

pub fn list_scan_roots(conn: &Connection) -> Result<Vec<String>, String> {
    let mut statement = conn
        .prepare("SELECT path FROM scan_roots ORDER BY path")
        .map_err(|error| db_error("读取扫描根目录失败", error))?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| db_error("读取扫描根目录失败", error))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_error("解析扫描根目录失败", error))
}

pub fn add_scan_root(conn: &Connection, path: &Path) -> Result<String, String> {
    let normalized = normalize_directory(path)?;
    let path = display_path(&normalized);
    conn.execute("INSERT OR IGNORE INTO scan_roots (path) VALUES (?1)", [&path])
        .map_err(|error| db_error("保存扫描根目录失败", error))?;
    Ok(path)
}

pub fn insert_project(conn: &Connection, project: &ProjectRecord) -> Result<(), String> {
    conn.execute(
        "INSERT INTO projects (
            id, name, path, kind, command, package_manager,
            runnable, manual, issue, ignored, updated
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10)",
        params![
            project.id,
            project.name,
            project.path,
            project.kind,
            project.command,
            project.package_manager,
            project.runnable,
            project.manual,
            project.issue,
            project.updated,
        ],
    )
    .map_err(|error| db_error("保存项目失败", error))?;
    Ok(())
}

pub fn pin_project(conn: &Connection, id: &str, pinned: bool) -> Result<ProjectRecord, String> {
    let changed = conn
        .execute(
            "UPDATE projects SET pinned = ?2 WHERE id = ?1 AND ignored = 0",
            params![id, pinned as i32],
        )
        .map_err(|error| db_error("更新置顶状态失败", error))?;
    if changed == 0 {
        return Err(format!("项目不存在: {id}"));
    }
    // 不更新 updated，置顶内仍按最近扫描时间排序。
    get_project(conn, id)?.ok_or_else(|| format!("项目不存在: {id}"))
}

pub fn get_project_pinned(conn: &Connection, id: &str) -> Result<bool, String> {
    conn.query_row("SELECT pinned FROM projects WHERE id = ?1", [id], |row| {
        row.get::<_, i64>(0)
    })
    .map(|value| value != 0)
    .map_err(|error| db_error("读取置顶状态失败", error))
}

pub fn remove_project_mark_ignored(conn: &Connection, id: &str) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE projects SET ignored = 1, updated = ?2 WHERE id = ?1",
            params![id, now()],
        )
        .map_err(|error| db_error("移除项目失败", error))?;
    if changed == 0 {
        return Err(format!("项目不存在: {id}"));
    }
    Ok(())
}

pub fn save_manual_command(
    conn: &Connection,
    id: &str,
    command: &str,
) -> Result<ProjectRecord, String> {
    let project = get_project(conn, id)?.ok_or_else(|| format!("项目不存在: {id}"))?;

    if !command.trim().is_empty() {
        conn.execute(
            "UPDATE projects
             SET command = ?2, runnable = 1, manual = 1, issue = NULL, updated = ?3
             WHERE id = ?1 AND ignored = 0",
            params![id, command, now()],
        )
        .map_err(|error| db_error("保存手动命令失败", error))?;
    } else {
        match crate::scanner::detect_project(Path::new(&project.path)) {
            crate::scanner::Detection::Candidate(auto) => {
                let (command, runnable, manual, issue) = if auto.runnable {
                    (auto.command, true, false, None)
                } else {
                    (String::new(), false, true, auto.issue)
                };
                conn.execute(
                    "UPDATE projects
                     SET name = ?2, kind = ?3, command = ?4, package_manager = ?5,
                         runnable = ?6, manual = ?7, issue = ?8, updated = ?9
                     WHERE id = ?1 AND ignored = 0",
                    params![
                        id,
                        auto.name,
                        auto.kind,
                        command,
                        auto.package_manager,
                        runnable,
                        manual,
                        issue,
                        now(),
                    ],
                )
                .map_err(|error| db_error("恢复自动配置失败", error))?;
            }
            crate::scanner::Detection::Invalid(issue) => {
                conn.execute(
                    "UPDATE projects
                     SET command = '', runnable = 0, manual = 1, issue = ?2, updated = ?3
                     WHERE id = ?1 AND ignored = 0",
                    params![id, issue, now()],
                )
                .map_err(|error| db_error("清空手动命令失败", error))?;
            }
        }
    }

    get_project(conn, id)?.ok_or_else(|| format!("项目不存在: {id}"))
}

pub fn add_manual_project(conn: &Connection, path: &Path) -> Result<ProjectRecord, String> {
    let normalized = normalize_directory(path)?;
    let path = display_path(&normalized);

    if let Some(existing) = get_any_project_by_path(conn, &path)? {
        let ignored = conn
            .query_row(
                "SELECT ignored FROM projects WHERE id = ?1",
                [&existing.id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| db_error("读取项目忽略状态失败", error))?;
        if ignored {
            conn.execute(
                "UPDATE projects SET ignored = 0, updated = ?2 WHERE id = ?1",
                params![existing.id, now()],
            )
            .map_err(|error| db_error("恢复项目失败", error))?;
        }
        if !existing.manual || existing.command.trim().is_empty() {
            if let crate::scanner::Detection::Candidate(auto) = crate::scanner::detect_project(&normalized) {
                upsert_auto_project(conn, &auto)?;
            }
        }
        return get_project(conn, &existing.id)?
            .ok_or_else(|| format!("项目不存在: {}", existing.id));
    }

    if let crate::scanner::Detection::Candidate(auto) = crate::scanner::detect_project(&normalized) {
        upsert_auto_project(conn, &auto)?;
        return get_project_by_path(conn, &path)?.ok_or_else(|| format!("项目不存在: {path}"));
    }

    let name = project_folder_name(&path);
    let project = ProjectRecord {
        id: Uuid::new_v4().to_string(),
        name,
        path,
        kind: "Web".to_string(),
        command: String::new(),
        package_manager: String::new(),
        runnable: false,
        manual: true,
        issue: Some("手动添加的项目需要配置启动命令".to_string()),
        updated: now(),
    };
    insert_project(conn, &project)?;
    Ok(project)
}

// Refresh manually added directories even when they are outside configured scan roots.
pub(crate) fn refresh_empty_project_configurations(conn: &Connection) -> Result<(), String> {
    for project in list_project_records(conn)? {
        if project.command.trim().is_empty() {
            if let crate::scanner::Detection::Candidate(auto) =
                crate::scanner::detect_project(Path::new(&project.path))
            {
                upsert_auto_project(conn, &auto)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn upsert_auto_project(
    conn: &Connection,
    auto: &AutoProject,
) -> Result<bool, String> {
    let state = conn
        .query_row(
            "SELECT manual, ignored, command FROM projects WHERE path = ?1",
            [&auto.path],
            |row| Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?, row.get::<_, String>(2)?)),
        )
        .optional()
        .map_err(|error| db_error("读取自动项目状态失败", error))?;

    match state {
        Some((_, true, _)) => Ok(false),
        Some((true, false, command)) if !command.trim().is_empty() => {
            conn.execute(
                "UPDATE projects
                 SET name = ?2, kind = ?3, package_manager = ?4, updated = ?5
                 WHERE path = ?1 AND ignored = 0",
                params![auto.path, auto.name, auto.kind, auto.package_manager, now()],
            )
            .map_err(|error| db_error("更新手动项目元数据失败", error))?;
            Ok(true)
        }
        Some((_, false, _)) => {
            conn.execute(
                "UPDATE projects
                 SET name = ?2, kind = ?3, command = ?4, package_manager = ?5,
                     runnable = ?6, manual = 0, issue = ?7, updated = ?8
                 WHERE path = ?1 AND ignored = 0",
                params![
                    auto.path,
                    auto.name,
                    auto.kind,
                    auto.command,
                    auto.package_manager,
                    auto.runnable,
                    auto.issue,
                    now(),
                ],
            )
            .map_err(|error| db_error("更新自动项目失败", error))?;
            Ok(true)
        }
        None => {
            let project = ProjectRecord {
                id: Uuid::new_v4().to_string(),
                name: auto.name.clone(),
                path: auto.path.clone(),
                kind: auto.kind.clone(),
                command: auto.command.clone(),
                package_manager: auto.package_manager.clone(),
                runnable: auto.runnable,
                manual: false,
                issue: auto.issue.clone(),
                updated: now(),
            };
            insert_project(conn, &project)?;
            Ok(true)
        }
    }
}

pub fn list_ignored_projects(conn: &Connection) -> Result<Vec<IgnoredProjectDto>, String> {
    let mut statement = conn
        .prepare(
            "SELECT id, custom_name, path FROM projects WHERE ignored = 1 ORDER BY name COLLATE NOCASE",
        )
        .map_err(|error| db_error("读取已忽略项目失败", error))?;
    let rows = statement
        .query_map([], |row| {
            let path: String = row.get(2)?;
            Ok(IgnoredProjectDto {
                id: row.get(0)?,
                name: effective_project_name(&path, row.get(1)?),
                path,
            })
        })
        .map_err(|error| db_error("读取已忽略项目失败", error))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_error("解析已忽略项目失败", error))
}

pub fn delete_ignored_project(conn: &Connection, id: &str) -> Result<(), String> {
    let transaction = conn.unchecked_transaction()
        .map_err(|error| db_error("开始删除项目失败", error))?;
    transaction.execute(
        "DELETE FROM project_commands WHERE project_id IN (SELECT id FROM projects WHERE id = ?1 AND ignored = 1)",
        [id],
    ).map_err(|error| db_error("删除项目快捷命令失败", error))?;
    let changed = transaction.execute(
        "DELETE FROM projects WHERE id = ?1 AND ignored = 1",
        [id],
    ).map_err(|error| db_error("删除已忽略项目失败", error))?;
    if changed == 0 {
        return Err("未找到已忽略的项目，或它已经恢复。".to_string());
    }
    transaction.commit().map_err(|error| db_error("保存项目删除结果失败", error))
}

pub fn restore_ignored_project(conn: &Connection, id: &str) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE projects SET ignored = 0, updated = ?2 WHERE id = ?1 AND ignored = 1",
            params![id, now()],
        )
        .map_err(|error| db_error("恢复项目失败", error))?;
    if changed == 0 {
        return Err("未找到已忽略的项目，或它已经恢复。".to_string());
    }
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
        row.get::<_, String>(0)
    })
    .optional()
    .map_err(|error| db_error("读取设置失败", error))
}

pub fn delete_setting(conn: &Connection, key: &str) -> Result<(), String> {
    conn.execute("DELETE FROM settings WHERE key = ?1", [key])
        .map(|_| ())
        .map_err(|error| db_error("删除设置失败", error))
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|error| db_error("保存设置失败", error))?;
    Ok(())
}

pub(crate) fn clipboard_created() -> String {
    Local::now().timestamp_millis().to_string()
}

pub(crate) fn clipboard_time() -> String {
    Local::now().format("%H:%M").to_string()
}

fn clipboard_from_row(row: &Row<'_>) -> rusqlite::Result<ClipboardItemDto> {
    Ok(ClipboardItemDto {
        id: row.get(0)?,
        kind: row.get(1)?,
        content: row.get(2)?,
        source: row.get(3)?,
        time: row.get(4)?,
        pinned: row.get(5)?,
        meta: row.get(6)?,
        path: row.get(7)?,
        image_path: row.get(8)?,
        dedup_key: row.get(9)?,
        created: row.get(10)?,
    })
}

pub fn list_clipboard_items(conn: &Connection) -> Result<Vec<ClipboardItemDto>, String> {
    let mut statement = conn
        .prepare(
            "SELECT id, kind, content, source, time, pinned, meta, path, image_path,
                    dedup_key, created
             FROM clipboard_items ORDER BY pinned DESC, created DESC",
        )
        .map_err(|error| db_error("读取剪切板记录失败", error))?;
    let rows = statement
        .query_map([], clipboard_from_row)
        .map_err(|error| db_error("读取剪切板记录失败", error))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_error("解析剪切板记录失败", error))
}

pub fn get_clipboard_item(
    conn: &Connection,
    id: &str,
) -> Result<Option<ClipboardItemDto>, String> {
    conn.query_row(
        "SELECT id, kind, content, source, time, pinned, meta, path, image_path,
                dedup_key, created
         FROM clipboard_items WHERE id = ?1",
        [id],
        clipboard_from_row,
    )
    .optional()
    .map_err(|error| db_error("读取剪切板记录失败", error))
}

/// 固定区之外保留的最近记录条数。
const CLIPBOARD_RECENT_LIMIT: usize = 10;

fn prune_clipboard(conn: &Connection) -> Result<Vec<String>, String> {
    // created 是固定长度的毫秒时间戳字符串，字典序与数值序一致，直接排序可命中索引。
    let mut statement = conn
        .prepare(
            "SELECT id, image_path FROM clipboard_items
             WHERE pinned = 0 AND id NOT IN (
                 SELECT id FROM clipboard_items WHERE pinned = 0
                 ORDER BY created DESC LIMIT ?1
             )",
        )
        .map_err(|error| db_error("整理剪切板记录失败", error))?;
    let rows = statement
        .query_map([CLIPBOARD_RECENT_LIMIT], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .map_err(|error| db_error("整理剪切板记录失败", error))?;
    let expired = rows.collect::<Result<Vec<_>, _>>().map_err(|error| db_error("整理剪切板记录失败", error))?;
    drop(statement);
    let mut removed = Vec::new();
    if expired.is_empty() {
        return Ok(removed);
    }
    let ids: Vec<String> = expired.iter().map(|(id, _)| id.clone()).collect();
    for (_, image) in &expired {
        if let Some(image) = image {
            removed.push(image.clone());
        }
    }
    let placeholders = ids.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
    conn.execute(
        &format!("DELETE FROM clipboard_items WHERE id IN ({placeholders})"),
        rusqlite::params_from_iter(ids.iter()),
    )
    .map_err(|error| db_error("淘汰旧剪切板记录失败", error))?;
    Ok(removed)
}

/// 插入或刷新一条剪切板记录；返回是否需要删除的旧图片路径。
pub fn upsert_clipboard_item(conn: &Connection, item: &ClipboardItemDto) -> Result<Vec<String>, String> {
    let existing = conn
        .query_row(
            "SELECT id, pinned FROM clipboard_items WHERE dedup_key = ?1",
            [&item.dedup_key],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?)),
        )
        .optional()
        .map_err(|error| db_error("检查重复剪切板记录失败", error))?;

    if let Some((id, pinned)) = existing {
        conn.execute(
            "UPDATE clipboard_items SET time = ?2, created = ?3, source = ?4, content = ?5
             WHERE id = ?1",
            params![id, item.time, item.created, item.source, item.content],
        )
        .map_err(|error| db_error("刷新剪切板记录失败", error))?;
        let _ = pinned;
        let mut removed = prune_clipboard(conn)?;
        // 重复图片不会替换记录里的旧图片路径，删除本次新写入的副本。
        if item.kind == "image" {
            if let Some(path) = &item.image_path {
                removed.push(path.clone());
            }
        }
        return Ok(removed);
    }

    conn.execute(
        "INSERT INTO clipboard_items (
            id, kind, content, source, time, pinned, meta, path, image_path,
            dedup_key, created
         ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9, ?10)",
        params![
            item.id, item.kind, item.content, item.source, item.time, item.meta,
            item.path, item.image_path, item.dedup_key, item.created,
        ],
    )
    .map_err(|error| db_error("保存剪切板记录失败", error))?;
    prune_clipboard(conn)
}

pub fn set_clipboard_pinned(
    conn: &Connection,
    id: &str,
    pinned: bool,
) -> Result<Vec<ClipboardItemDto>, String> {
    if pinned {
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM clipboard_items WHERE pinned = 1", [], |row| row.get(0))
            .map_err(|error| db_error("统计固定记录失败", error))?;
        if count >= 5 {
            return Err("最多固定 5 条，请先取消一条已有固定记录。".to_string());
        }
    }
    conn.execute(
        "UPDATE clipboard_items SET pinned = ?2 WHERE id = ?1",
        params![id, pinned as i32],
    )
    .map_err(|error| db_error("更新固定状态失败", error))?;
    for image in prune_clipboard(conn)? {
        let _ = fs::remove_file(image);
    }
    list_clipboard_items(conn)
}

/// mode: "recent" 只清未固定；"all" 清全部。返回需要删除的图片路径。
pub fn clear_clipboard(conn: &Connection, mode: &str) -> Result<Vec<String>, String> {
    let delete_where = if mode == "all" { "" } else { "WHERE pinned = 0" };
    let image_where = if mode == "all" {
        "WHERE image_path IS NOT NULL"
    } else {
        "WHERE pinned = 0 AND image_path IS NOT NULL"
    };
    let mut statement = conn
        .prepare(&format!("SELECT image_path FROM clipboard_items {image_where}"))
        .map_err(|error| db_error("读取待清理剪切板图片失败", error))?;
    let rows = statement
        .query_map([], |row| row.get::<_, Option<String>>(0))
        .map_err(|error| db_error("读取待清理剪切板图片失败", error))?;
    let images = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_error("读取待清理剪切板图片失败", error))?
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
    drop(statement);
    conn.execute(
        &format!("DELETE FROM clipboard_items {delete_where}"),
        [],
    )
    .map_err(|error| db_error("清空剪切板记录失败", error))?;
    Ok(images)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_project_names_immediately_use_folders_after_idempotent_migration() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE projects (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE,
                kind TEXT NOT NULL, command TEXT NOT NULL, package_manager TEXT NOT NULL,
                runnable INTEGER NOT NULL, manual INTEGER NOT NULL, issue TEXT,
                ignored INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL
             );
             INSERT INTO projects VALUES
                ('active', 'old-manifest', '/missing/folder-active', 'Web', 'npm run dev', 'npm', 1, 0, NULL, 0, 'old'),
                ('ignored', 'old-ignored', '/missing/folder-ignored', 'Web', '', '', 0, 1, NULL, 1, 'old');"
        ).unwrap();
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();
        assert_eq!(list_project_records(&conn).unwrap()[0].name, "folder-active");
        assert_eq!(get_project(&conn, "active").unwrap().unwrap().name, "folder-active");
        assert_eq!(get_project_by_path(&conn, "/missing/folder-active").unwrap().unwrap().name, "folder-active");
        assert_eq!(list_ignored_projects(&conn).unwrap()[0].name, "folder-ignored");
        assert_eq!(get_project_custom_name(&conn, "active").unwrap(), None);
        rename_project(&conn, "active", "Custom").unwrap();
        init_schema(&conn).unwrap();
        assert_eq!(get_project_custom_name(&conn, "active").unwrap().as_deref(), Some("Custom"));
    }

    #[test]
    fn custom_project_name_survives_scan_commands_restart_and_ignore_restore() {
        let directory = tempfile::tempdir().unwrap();
        let project_dir = directory.path().join("folder-name");
        fs::create_dir(&project_dir).unwrap();
        detected_fixture(&project_dir, true);
        let database = directory.path().join("names.sqlite");
        let conn = Connection::open(&database).unwrap();
        init_schema(&conn).unwrap();
        let project = add_manual_project(&conn, &project_dir).unwrap();
        assert_eq!(project.name, "folder-name");
        let renamed = rename_project(&conn, &project.id, "  My Project  ").unwrap();
        assert_eq!(renamed.name, "My Project");
        assert_eq!(renamed.command, project.command);
        assert_eq!(renamed.manual, project.manual);
        crate::scanner::scan_root(&conn, &project_dir).unwrap();
        assert_eq!(get_project(&conn, &project.id).unwrap().unwrap().name, "My Project");
        save_manual_command(&conn, &project.id, "yarn custom").unwrap();
        crate::scanner::scan_root(&conn, &project_dir).unwrap();
        let after = get_project(&conn, &project.id).unwrap().unwrap();
        assert_eq!(after.name, "My Project");
        assert_eq!(after.command, "yarn custom");
        assert_eq!(save_manual_command(&conn, &project.id, "").unwrap().name, "My Project");
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        assert_eq!(list_ignored_projects(&conn).unwrap()[0].name, "My Project");
        assert_eq!(crate::scanner::scan_root(&conn, &project_dir).unwrap(), 0);
        drop(conn);
        let conn = Connection::open(&database).unwrap();
        init_schema(&conn).unwrap();
        assert_eq!(get_project_custom_name(&conn, &project.id).unwrap().as_deref(), Some("My Project"));
        restore_ignored_project(&conn, &project.id).unwrap();
        assert_eq!(get_project(&conn, &project.id).unwrap().unwrap().name, "My Project");
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        assert_eq!(add_manual_project(&conn, &project_dir).unwrap().name, "My Project");
        let reset = rename_project(&conn, &project.id, " \t ").unwrap();
        assert_eq!(reset.name, "folder-name");
        assert_eq!(get_project_custom_name(&conn, &project.id).unwrap(), None);
        assert_eq!(rename_project(&conn, &project.id, "").unwrap().name, "folder-name");
        let dto = reset.into_dto("stopped".to_string(), None);
        assert_eq!(dto.folder_name, "folder-name");
        assert!(dto.custom_name.is_none());
    }

    #[test]
    fn custom_project_name_validates_characters_and_unicode_length() {
        let directory = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_manual_project(&conn, directory.path()).unwrap();
        let boundary = "名".repeat(100);
        assert_eq!(rename_project(&conn, &project.id, &boundary).unwrap().name, boundary);
        for invalid in ["名".repeat(101), "a\nb".to_string(), "a\rb".to_string(), "a\0b".to_string(), "a\u{2028}b".to_string()] {
            assert!(rename_project(&conn, &project.id, &invalid).is_err());
            assert_eq!(get_project(&conn, &project.id).unwrap().unwrap().name, boundary);
        }
        assert!(rename_project(&conn, "missing", "Name").is_err());
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        assert!(rename_project(&conn, &project.id, "Name").is_err());
    }

    #[test]
    fn quick_commands_persist_multiline_updates_and_project_restore() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("commands.sqlite");
        let conn = Connection::open(&database).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON").unwrap();
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();
        let project = add_manual_project(&conn, directory.path()).unwrap();
        let command = "  nvm use 20\nnpm run build\n";
        let first = save_quick_command(&conn, &project.id, None, " Build ", command).unwrap();
        let second = save_quick_command(&conn, &project.id, None, "Test", "npm test").unwrap();
        assert_eq!(first.name, "Build");
        assert_eq!(first.command, command);
        assert_ne!(first.id, second.id);
        let edited = save_quick_command(&conn, &project.id, Some(&first.id), "Build release", command).unwrap();
        assert_eq!(edited.id, first.id);
        assert_eq!(list_quick_commands(&conn, &project.id).unwrap().len(), 2);
        assert_eq!(get_project(&conn, &project.id).unwrap().unwrap().command, project.command);
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        assert!(list_quick_commands(&conn, &project.id).is_err());
        assert!(save_quick_command(&conn, &project.id, None, "Ignored", "echo no").is_err());
        assert!(delete_quick_command(&conn, &project.id, &first.id).is_err());
        drop(conn);
        let conn = Connection::open(&database).unwrap();
        init_schema(&conn).unwrap();
        restore_ignored_project(&conn, &project.id).unwrap();
        assert_eq!(get_quick_command(&conn, &project.id, &first.id).unwrap(), Some(edited));
        assert_eq!(list_quick_commands(&conn, &project.id).unwrap().len(), 2);
        delete_quick_command(&conn, &project.id, &second.id).unwrap();
        assert_eq!(list_quick_commands(&conn, &project.id).unwrap().len(), 1);
        assert!(delete_quick_command(&conn, &project.id, &second.id).is_err());
        let json = serde_json::to_value(first).unwrap();
        assert_eq!(json["projectId"], project.id);
    }

    #[test]
    fn quick_command_validation_and_ids_are_project_scoped() {
        let directory = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_manual_project(&conn, directory.path()).unwrap();
        let other = add_manual_project(&conn, other.path()).unwrap();
        let first = save_quick_command(&conn, &project.id, None, "Build", "npm run build").unwrap();
        for (name, command) in [(" \n", "echo ok"), ("Name", "\n\t "), ("a\0b", "echo ok"), ("Name", "a\0b")] {
            assert!(save_quick_command(&conn, &project.id, None, name, command).is_err());
        }
        assert!(save_quick_command(&conn, &project.id, None, " Build ", "echo duplicate").is_err());
        let second = save_quick_command(&conn, &project.id, None, "Test", "npm test").unwrap();
        assert!(save_quick_command(&conn, &project.id, Some(&second.id), "Build", "echo duplicate").is_err());
        assert!(save_quick_command(&conn, &other.id, Some(&first.id), "Stolen", "echo no").is_err());
        assert!(save_quick_command(&conn, &project.id, Some("missing"), "Missing", "echo no").is_err());
        assert!(delete_quick_command(&conn, &other.id, &first.id).is_err());
        assert!(get_quick_command(&conn, &other.id, &first.id).unwrap().is_none());
        assert_eq!(get_quick_command(&conn, &project.id, &first.id).unwrap(), Some(first));
        assert!(save_quick_command(&conn, "missing", None, "Name", "echo no").is_err());
        assert!(list_quick_commands(&conn, "missing").is_err());
        save_quick_command(&conn, &other.id, None, "Build", "echo other").unwrap();
    }

    fn detected_fixture(directory: &Path, ready: bool) {
        fs::write(directory.join("package.json"),
            r#"{"name":"detected-name","scripts":{"dev":"vite"},"packageManager":"yarn@1.22.22"}"#).unwrap();
        fs::create_dir_all(directory.join("node_modules")).unwrap();
        if ready {
            fs::create_dir_all(directory.join("node_modules/dependency")).unwrap();
        }
    }

    #[test]
    fn manual_add_detects_dev_command_and_dependency_readiness() {
        for ready in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            detected_fixture(directory.path(), ready);
            let conn = Connection::open_in_memory().unwrap();
            init_schema(&conn).unwrap();
            let project = add_manual_project(&conn, directory.path()).unwrap();
            assert_eq!(project.name, project_folder_name(&display_path(&fs::canonicalize(directory.path()).unwrap())));
            assert_eq!(project.command, "yarn dev");
            assert_eq!(project.package_manager, "yarn");
            assert_eq!(project.runnable, ready);
            assert_eq!(project.issue.is_none(), ready);
            assert!(!project.manual);
        }
    }

    #[test]
    fn existing_empty_manual_command_acquires_detection_on_add_and_scan() {
        for rescan in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            let conn = Connection::open_in_memory().unwrap();
            init_schema(&conn).unwrap();
            let original = add_manual_project(&conn, directory.path()).unwrap();
            assert!(original.manual);
            detected_fixture(directory.path(), true);
            if rescan {
                crate::scanner::scan_root(&conn, directory.path()).unwrap();
            } else {
                add_manual_project(&conn, directory.path()).unwrap();
            }
            let project = get_project(&conn, &original.id).unwrap().unwrap();
            assert_eq!(project.command, "yarn dev");
            assert!(project.runnable);
            assert!(!project.manual);
        }
    }

    #[test]
    fn refresh_detects_empty_manual_projects_outside_scan_roots() {
        let directory = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let original = add_manual_project(&conn, directory.path()).unwrap();
        assert!(list_scan_roots(&conn).unwrap().is_empty());
        detected_fixture(directory.path(), true);
        refresh_empty_project_configurations(&conn).unwrap();
        let project = get_project(&conn, &original.id).unwrap().unwrap();
        assert_eq!(project.command, "yarn dev");
        assert!(project.runnable);
        assert!(!project.manual);
        save_manual_command(&conn, &original.id, "yarn custom").unwrap();
        refresh_empty_project_configurations(&conn).unwrap();
        assert_eq!(get_project(&conn, &original.id).unwrap().unwrap().command, "yarn custom");
    }

    #[test]
    fn explicit_manual_command_survives_add_restore_and_scan() {
        let directory = tempfile::tempdir().unwrap();
        detected_fixture(directory.path(), true);
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let original = add_manual_project(&conn, directory.path()).unwrap();
        let command = "nvm use 16\nyarn custom";
        save_manual_command(&conn, &original.id, command).unwrap();
        remove_project_mark_ignored(&conn, &original.id).unwrap();
        let restored = add_manual_project(&conn, directory.path()).unwrap();
        assert_eq!(restored.id, original.id);
        assert_eq!(restored.command, command);
        crate::scanner::scan_root(&conn, directory.path()).unwrap();
        let project = get_project(&conn, &original.id).unwrap().unwrap();
        assert_eq!(project.command, command);
        assert!(project.manual);
        assert!(project.runnable);
    }

    #[test]
    fn ignored_empty_manual_project_stays_ignored_during_scan() {
        let directory = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let original = add_manual_project(&conn, directory.path()).unwrap();
        remove_project_mark_ignored(&conn, &original.id).unwrap();
        detected_fixture(directory.path(), true);
        assert_eq!(crate::scanner::scan_root(&conn, directory.path()).unwrap(), 0);
        assert!(get_project(&conn, &original.id).unwrap().is_none());
        let restored = add_manual_project(&conn, directory.path()).unwrap();
        assert_eq!(restored.id, original.id);
        assert_eq!(restored.command, "yarn dev");
        assert!(!restored.manual);
    }

    fn clip(id: &str, key: &str, created: &str) -> ClipboardItemDto {
        ClipboardItemDto {
            id: id.to_string(),
            kind: "text".to_string(),
            content: format!("content {id}"),
            source: "Terminal".to_string(),
            time: "12:00".to_string(),
            pinned: false,
            meta: None,
            path: None,
            image_path: None,
            dedup_key: key.to_string(),
            created: created.to_string(),
        }
    }

    #[test]
    fn clipboard_dedup_and_recent_capacity() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        for index in 0..12 {
            upsert_clipboard_item(&conn, &clip(&format!("c{index}"), &format!("k{index}"), &format!("{index}"))).unwrap();
        }
        let items = list_clipboard_items(&conn).unwrap();
        assert_eq!(items.len(), 10);
        assert!(items.iter().any(|item| item.id == "c11"));
        assert!(!items.iter().any(|item| item.id == "c0"));

        // 重复内容只刷新时间，不新增条目。
        let refreshed = clip("c-dup", "k11", "99");
        upsert_clipboard_item(&conn, &refreshed).unwrap();
        let items = list_clipboard_items(&conn).unwrap();
        assert_eq!(items.len(), 10);
        assert_eq!(items[0].id, "c11");
    }

    #[test]
    fn clipboard_pin_limit_and_clear_rules() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        for index in 0..7 {
            upsert_clipboard_item(&conn, &clip(&format!("p{index}"), &format!("pk{index}"), &format!("{index}"))).unwrap();
        }
        for index in 0..5 {
            set_clipboard_pinned(&conn, &format!("p{index}"), true).unwrap();
        }
        assert!(set_clipboard_pinned(&conn, "p5", true).is_err(), "固定区最多 5 条");

        clear_clipboard(&conn, "recent").unwrap();
        let items = list_clipboard_items(&conn).unwrap();
        assert_eq!(items.len(), 5);
        assert!(items.iter().all(|item| item.pinned));

        clear_clipboard(&conn, "all").unwrap();
        assert!(list_clipboard_items(&conn).unwrap().is_empty());
    }

    #[test]
    fn pinned_projects_sort_first_and_survive_ignore_restore() {
        let temp = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let workspace = temp.path().join("workspace");
        std::fs::create_dir_all(workspace.join("alpha")).unwrap();
        std::fs::create_dir_all(workspace.join("beta")).unwrap();
        for name in ["alpha", "beta"] {
            std::fs::write(
                workspace.join(name).join("package.json"),
                r#"{"name":"x","scripts":{"dev":"vite"}}"#,
            )
            .unwrap();
        }
        add_scan_root(&conn, &workspace).unwrap();
        crate::scanner::scan_all(&conn).unwrap();
        let mut records = list_project_records(&conn).unwrap();
        assert_eq!(records.len(), 2);
        records.sort_by(|a, b| a.name.cmp(&b.name));
        let later = records.iter().find(|r| r.name == "beta").unwrap().clone();
        pin_project(&conn, &later.id, true).unwrap();
        let records = list_project_records(&conn).unwrap();
        assert_eq!(records[0].name, "beta", "置顶项目应排在最前");
        assert_eq!(get_project_pinned(&conn, &later.id).unwrap(), true);

        remove_project_mark_ignored(&conn, &later.id).unwrap();
        restore_ignored_project(&conn, &later.id).unwrap();
        let records = list_project_records(&conn).unwrap();
        assert_eq!(records[0].name, "beta", "忽略并恢复后置顶仍保持");
        assert_eq!(get_project_pinned(&conn, &later.id).unwrap(), true);

        pin_project(&conn, &later.id, false).unwrap();
        assert_eq!(get_project_pinned(&conn, &later.id).unwrap(), false, "取消置顶后状态应清除");
        assert!(pin_project(&conn, "missing", true).is_err());
    }

    #[test]
    fn ignored_project_can_be_restored() {
        let temp = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_manual_project(&conn, temp.path()).unwrap();
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        assert!(list_project_records(&conn).unwrap().is_empty());
        assert_eq!(list_ignored_projects(&conn).unwrap().len(), 1);
        restore_ignored_project(&conn, &project.id).unwrap();
        assert_eq!(list_project_records(&conn).unwrap().len(), 1);
        assert!(list_ignored_projects(&conn).unwrap().is_empty());
    }

    #[test]
    fn ignored_project_deletion_cleans_commands_and_allows_rediscovery() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("project");
        fs::create_dir(&path).unwrap();
        let manifest = r#"{"scripts":{"dev":"vite"}}"#;
        fs::write(path.join("package.json"), manifest).unwrap();
        let database = temp.path().join("test.db");
        let conn = Connection::open(&database).unwrap();
        init_schema(&conn).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        add_scan_root(&conn, &path).unwrap();
        let project = add_manual_project(&conn, &path).unwrap();
        save_quick_command(&conn, &project.id, None, "Build", "pnpm build").unwrap();
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        delete_ignored_project(&conn, &project.id).unwrap();
        assert!(list_ignored_projects(&conn).unwrap().is_empty());
        let commands: i64 = conn.query_row("SELECT COUNT(*) FROM project_commands", [], |row| row.get(0)).unwrap();
        assert_eq!(commands, 0);
        assert_eq!(fs::read_to_string(path.join("package.json")).unwrap(), manifest);
        drop(conn);
        let conn = Connection::open(&database).unwrap();
        assert!(list_ignored_projects(&conn).unwrap().is_empty());
        crate::scanner::scan_all(&conn).unwrap();
        let projects = list_project_records(&conn).unwrap();
        assert_eq!(projects.len(), 1);
        assert_ne!(projects[0].id, project.id);
    }

    #[test]
    fn ignored_project_deletion_rejects_restored_and_missing_projects() {
        let temp = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_manual_project(&conn, temp.path()).unwrap();
        save_quick_command(&conn, &project.id, None, "Build", "pnpm build").unwrap();
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        restore_ignored_project(&conn, &project.id).unwrap();
        assert!(delete_ignored_project(&conn, &project.id).is_err());
        assert!(delete_ignored_project(&conn, "missing").is_err());
        assert_eq!(list_project_records(&conn).unwrap().len(), 1);
        assert_eq!(list_quick_commands(&conn, &project.id).unwrap().len(), 1);
    }

    #[test]
    fn ignored_project_deletion_rolls_back_when_project_delete_fails() {
        let temp = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_manual_project(&conn, temp.path()).unwrap();
        save_quick_command(&conn, &project.id, None, "Build", "pnpm build").unwrap();
        remove_project_mark_ignored(&conn, &project.id).unwrap();
        conn.execute_batch("CREATE TRIGGER fail_delete BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT, 'test failure'); END;").unwrap();
        assert!(delete_ignored_project(&conn, &project.id).is_err());
        assert_eq!(list_ignored_projects(&conn).unwrap().len(), 1);
        let commands: i64 = conn.query_row("SELECT COUNT(*) FROM project_commands", [], |row| row.get(0)).unwrap();
        assert_eq!(commands, 1);
    }

    #[test]
    fn clipboard_pause_setting_is_persisted() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        assert_eq!(get_setting(&conn, "clipboard_paused").unwrap(), None);
        set_setting(&conn, "clipboard_paused", "1").unwrap();
        assert_eq!(get_setting(&conn, "clipboard_paused").unwrap(), Some("1".to_string()));
        delete_setting(&conn, "clipboard_paused").unwrap();
        assert_eq!(get_setting(&conn, "clipboard_paused").unwrap(), None);
    }
}

pub(crate) fn mark_auto_project_invalid(
    conn: &Connection,
    path: &str,
    issue: &str,
) -> Result<(), String> {
    conn.execute(
        "UPDATE projects
         SET command = '', runnable = 0, issue = ?2, updated = ?3
         WHERE path = ?1 AND ignored = 0 AND manual = 0",
        params![path, issue, now()],
    )
    .map_err(|error| db_error("更新项目配置异常失败", error))?;
    Ok(())
}
