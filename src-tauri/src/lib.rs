mod panel;
mod ai;
mod clipboard;
mod db;
mod models;
mod ocr;
mod printer;
mod process;
mod project_commands;
mod preview;
mod proxy_apps;
mod quotas;
mod scanner;
mod reminders;
mod services;
mod telemetry;
mod tool_files;

use models::{BootstrapDto, ClipboardItemDto, IgnoredProjectDto, ProjectDto};
use process::RuntimeState;
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl};

struct AppState {
    db: Mutex<Connection>,
    runtime: Arc<RuntimeState>,
    services: Arc<Mutex<services::ServiceManager>>,
    overview_sampler: telemetry::OverviewSampler,
    clipboard_paused: Arc<AtomicBool>,
    data_dir: std::path::PathBuf,
}

fn project_dtos(app: &AppHandle) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    Ok(db::list_project_records(&conn)?
        .into_iter()
        .map(|record| {
            let (status, port) = process::snapshot(&state.runtime, &record.id);
            let quick_commands = db::list_quick_commands(&conn, &record.id)?;
            let mut dto = record.into_dto(status, port);
            dto.custom_name = db::get_project_custom_name(&conn, &dto.id)?;
            dto.pinned = db::get_project_pinned(&conn, &dto.id)?;
            dto.quick_commands = quick_commands;
            Ok(dto)
        })
        .collect::<Result<Vec<_>, String>>()?)
}

// System inspection and termination waits must never block the native event loop.
// A single manager lock serializes scans and stops across all webviews.
#[tauri::command]
async fn scan_services(app: AppHandle) -> Result<services::ScanResult, String> {
    let state = app.state::<AppState>();
    let manager = state.services.clone();
    let runtime = state.runtime.clone();
    tauri::async_runtime::spawn_blocking(move || {
        manager.lock().map_err(|_| "无法锁定服务监控状态。".to_string())?
            .scan(&process::managed_roots(&runtime))
    }).await.map_err(|error| format!("服务扫描任务失败：{error}"))?
}

#[tauri::command]
async fn stop_service(app: AppHandle, request: services::StopRequest) -> Result<services::StopResult, String> {
    let state = app.state::<AppState>();
    let manager = state.services.clone();
    let runtime = state.runtime.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        manager.lock().map_err(|_| "无法锁定服务监控状态。".to_string())?
            .stop(request, &process::managed_roots(&runtime))
    }).await.map_err(|error| format!("停止服务任务失败：{error}"))?;
    let _ = app.emit("services-changed", ());
    result
}

#[tauri::command]
fn get_bootstrap(app: AppHandle) -> Result<BootstrapDto, String> {
    let state = app.state::<AppState>();
    let (roots, dir) = {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::refresh_empty_project_configurations(&conn)?;
        let roots = db::list_scan_roots(&conn)?;
        let dir = app
            .path()
            .app_data_dir()
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_default();
        (roots, dir)
    };
    drop(state);
    Ok(BootstrapDto {
        projects: project_dtos(&app)?,
        scan_roots: roots,
        data_dir: dir,
    })
}

#[tauri::command]
fn scan_all_projects(app: AppHandle) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        scanner::scan_all(&conn)?;
        db::refresh_empty_project_configurations(&conn)?;
    }
    drop(state);
    project_dtos(&app)
}

#[tauri::command]
fn add_scan_root(app: AppHandle, path: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        let root = db::add_scan_root(&conn, Path::new(&path))?;
        scanner::scan_root(&conn, Path::new(&root))?;
    }
    drop(state);
    project_dtos(&app)
}

#[tauri::command]
fn add_project(app: AppHandle, path: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::add_manual_project(&conn, Path::new(&path))?;
    }
    drop(state);
    project_dtos(&app)
}

#[tauri::command]
fn rename_project(app: AppHandle, id: String, name: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::rename_project(&conn, &id, &name)?;
    }
    let projects = project_dtos(&app)?;
    let _ = app.emit("projects-updated", ());
    Ok(projects)
}

#[tauri::command]
fn pin_project(app: AppHandle, id: String, pinned: bool) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::pin_project(&conn, &id, pinned)?;
    }
    let projects = project_dtos(&app)?;
    let _ = app.emit("projects-updated", ());
    Ok(projects)
}

#[tauri::command]
fn save_run_command(app: AppHandle, id: String, command: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    if process::is_active(&state.runtime, &id) {
        return Err("服务运行中不能修改启动命令，请先停止。".to_string());
    }
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::save_manual_command(&conn, &id, command.trim())?;
    }
    drop(state);
    project_dtos(&app)
}

const AI_KEY_SETTING: &str = "ai_api_key";

fn read_ai_settings(app: &AppHandle) -> Result<ai::AiSettings, String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    let configured = db::get_setting(&conn, AI_KEY_SETTING)?
        .map(|key| !key.trim().is_empty())
        .unwrap_or(false);
    Ok(ai::AiSettings { configured, model: ai::DEFAULT_MODEL.to_string() })
}

#[tauri::command]
fn get_ai_settings(app: AppHandle) -> Result<ai::AiSettings, String> {
    read_ai_settings(&app)
}

#[tauri::command]
fn set_ai_api_key(app: AppHandle, key: String) -> Result<ai::AiSettings, String> {
    let key = key.trim();
    if key.len() < 8 || key.len() > 200 || !key.chars().all(|ch| ch.is_ascii_graphic()) {
        return Err("API Key 格式不正确，请粘贴完整的 DeepSeek Key。".to_string());
    }
    {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::set_setting(&conn, AI_KEY_SETTING, key)?;
    }
    read_ai_settings(&app)
}

#[tauri::command]
fn clear_ai_api_key(app: AppHandle) -> Result<ai::AiSettings, String> {
    {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::delete_setting(&conn, AI_KEY_SETTING)?;
    }
    read_ai_settings(&app)
}

#[tauri::command]
async fn ai_suggest_commands(app: AppHandle, id: String, description: String) -> Result<Vec<ai::AiSuggestion>, String> {
    let description = description.trim();
    if description.chars().count() > 2000 {
        return Err("描述最多 2000 字。".to_string());
    }
    let record = project_record(&app, &id)?;
    let api_key = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::get_setting(&conn, AI_KEY_SETTING)?
    };
    let Some(api_key) = api_key.filter(|key| !key.trim().is_empty()) else {
        return Err("请先在设置中配置 DeepSeek API Key。".to_string());
    };
    let root = Path::new(&record.path);
    if !root.is_dir() {
        return Err("项目目录不存在，请重新扫描或移除项目。".to_string());
    }
    let context = ai::collect_context(root);
    ai::suggest(ai::ENDPOINT, &api_key, ai::DEFAULT_MODEL, &record, &context, description).await
}

#[tauri::command]
fn remove_project(app: AppHandle, id: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    if process::is_active(&state.runtime, &id) {
        return Err("服务运行中不能直接移除项目，请先停止。".to_string());
    }
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::remove_project_mark_ignored(&conn, &id)?;
    }
    drop(state);
    project_dtos(&app)
}

fn project_record(app: &AppHandle, id: &str) -> Result<models::ProjectRecord, String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    db::get_project(&conn, id)?.ok_or_else(|| "项目不存在。".to_string())
}

#[tauri::command]
fn get_project_scripts(app: AppHandle, id: String) -> Result<Vec<models::ScriptEntry>, String> {
    let record = project_record(&app, &id)?;
    project_commands::list_scripts(Path::new(&record.path))
}

#[tauri::command]
fn save_quick_command(app: AppHandle, project_id: String, id: Option<String>, name: String, command: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::save_quick_command(&conn, &project_id, id.as_deref(), &name, &command)?;
    }
    let projects = project_dtos(&app)?;
    let _ = app.emit("projects-updated", ());
    Ok(projects)
}

#[tauri::command]
fn delete_quick_command(app: AppHandle, project_id: String, id: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::delete_quick_command(&conn, &project_id, &id)?;
    }
    let projects = project_dtos(&app)?;
    let _ = app.emit("projects-updated", ());
    Ok(projects)
}

#[tauri::command]
fn run_quick_command(app: AppHandle, project_id: String, id: String) -> Result<(), String> {
    let mut record = project_record(&app, &project_id)?;
    let state = app.state::<AppState>();
    let quick = {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::get_quick_command(&conn, &project_id, &id)?.ok_or("快捷命令不存在")?
    };
    record.command = quick.command;
    record.runnable = true;
    process::start(app.clone(), state.runtime.clone(), record)
}

#[tauri::command]
fn get_theme(app: AppHandle) -> Result<Option<String>, String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    Ok(db::get_setting(&conn, "theme")?.filter(|value| ["light", "dark", "system"].contains(&value.as_str())))
}

#[tauri::command]
fn set_theme(app: AppHandle, theme: String) -> Result<(), String> {
    if !["dark", "light", "system"].contains(&theme.as_str()) { return Err("无效主题".to_string()); }
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::set_setting(&conn, "theme", &theme)?;
    }
    app.emit("theme-changed", &theme).map_err(|error| error.to_string())
}

#[tauri::command]
async fn get_overview_telemetry(app: AppHandle) -> Result<telemetry::OverviewTelemetryDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state.overview_sampler.sample(&state.db, &state.runtime, &state.data_dir)
    })
    .await
    .map_err(|error| format!("读取系统状态任务失败：{error}"))?
}

#[tauri::command]
async fn get_proxy_apps_status() -> Result<Vec<proxy_apps::ProxyAppStatusDto>, String> {
    tauri::async_runtime::spawn_blocking(proxy_apps::list_statuses)
        .await
        .map_err(|error| format!("读取代理应用状态失败：{error}"))?
}

#[tauri::command]
async fn launch_proxy_app(id: String) -> Result<Vec<proxy_apps::ProxyAppStatusDto>, String> {
    tauri::async_runtime::spawn_blocking(move || proxy_apps::launch(&id))
        .await
        .map_err(|error| format!("启动应用失败：{error}"))?
}

#[tauri::command]
async fn quit_proxy_app(id: String) -> Result<Vec<proxy_apps::ProxyAppStatusDto>, String> {
    tauri::async_runtime::spawn_blocking(move || proxy_apps::quit(&id))
        .await
        .map_err(|error| format!("退出应用失败：{error}"))?
}

#[tauri::command]
async fn restart_proxy_app(id: String) -> Result<Vec<proxy_apps::ProxyAppStatusDto>, String> {
    tauri::async_runtime::spawn_blocking(move || proxy_apps::restart(&id))
        .await
        .map_err(|error| format!("重启应用失败：{error}"))?
}

fn read_magpie_endpoint(app: &AppHandle) -> Result<String, String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    let saved = db::get_setting(&conn, quotas::MAGPIE_ENDPOINT_SETTING)?;
    Ok(saved
        .as_deref()
        .and_then(|value| quotas::normalize_endpoint(value).ok())
        .unwrap_or_else(|| quotas::DEFAULT_MAGPIE_ENDPOINT.to_string()))
}

#[tauri::command]
fn get_magpie_config(app: AppHandle) -> Result<quotas::MagpieConfigDto, String> {
    Ok(quotas::MagpieConfigDto {
        endpoint: read_magpie_endpoint(&app)?,
    })
}

#[tauri::command]
fn set_magpie_config(app: AppHandle, endpoint: String) -> Result<quotas::MagpieConfigDto, String> {
    let normalized = quotas::normalize_endpoint(&endpoint)?;
    {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::set_setting(&conn, quotas::MAGPIE_ENDPOINT_SETTING, &normalized)?;
    }
    Ok(quotas::MagpieConfigDto { endpoint: normalized })
}

#[tauri::command]
async fn fetch_magpie_quotas(app: AppHandle) -> Result<quotas::QuotaSnapshotDto, String> {
    let endpoint = read_magpie_endpoint(&app)?;
    quotas::fetch_quotas(&endpoint).await
}

#[tauri::command]
fn start_project(app: AppHandle, id: String) -> Result<(), String> {
    let record = project_record(&app, &id)?;
    let state = app.state::<AppState>();
    let project_name = record.name.clone();
    process::start(app.clone(), state.runtime.clone(), record)?;
    if let Ok(conn) = state.db.lock() {
        let _ = db::record_project_session_start(&conn, &id, &project_name);
    }
    Ok(())
}

#[tauri::command]
fn stop_project(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let result = process::stop(app.clone(), state.runtime.clone(), &id);
    if let Ok(conn) = state.db.lock() {
        let _ = db::record_project_session_end(&conn, &id);
    }
    result
}

#[tauri::command]
async fn restart_project(app: AppHandle, id: String) -> Result<(), String> {
    let runtime = app.state::<AppState>().runtime.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut record = project_record(&app, &id)?;
        if let Some(command) = process::last_command(&runtime, &id) {
            record.command = command;
            record.runnable = true;
        }
        process::restart(app, runtime, record)
    }).await.map_err(|error| format!("重启项目任务失败：{error}"))?
}

#[tauri::command]
fn get_project_logs(app: AppHandle, id: String) -> Result<Vec<models::LogLine>, String> {
    let state = app.state::<AppState>();
    Ok(process::logs_for(&state.runtime, &id))
}

#[tauri::command]
fn clear_project_logs(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    process::clear_logs(&state.runtime, &id);
    Ok(())
}

#[tauri::command]
fn open_project(app: AppHandle, id: String, target: String) -> Result<(), String> {
    let record = project_record(&app, &id)?;
    let status = match target.as_str() {
        "Finder" => Command::new("open").arg(&record.path).status(),
        "Terminal" => Command::new("open").args(["-a", "Terminal", &record.path]).status(),
        "VS Code" => Command::new("open").args(["-a", "Visual Studio Code", &record.path]).status(),
        "Cursor" => Command::new("open").args(["-a", "Cursor", &record.path]).status(),
        other => return Err(format!("不支持的打开方式: {other}")),
    }
    .map_err(|error| format!("打开失败：{error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("无法使用 {target} 打开项目，请确认该应用已安装。"))
    }
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("只允许打开 http/https 链接。".to_string());
    }
    Command::new("open")
        .arg(&url)
        .status()
        .map_err(|error| format!("打开链接失败：{error}"))?;
    Ok(())
}

#[tauri::command]
async fn quit_app(app: AppHandle, mode: String) -> Result<(), String> {
    if mode == "stopped" {
        let runtime = app.state::<AppState>().runtime.clone();
        let emitter = app.clone();
        tauri::async_runtime::spawn_blocking(move || process::stop_all_and_wait(emitter, runtime))
            .await.map_err(|error| format!("停止服务任务失败：{error}"))??;
    }
    // "left" 模式不停止进程，直接退出；托管关系随之解除。
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn get_clipboard_items(app: AppHandle) -> Result<Vec<ClipboardItemDto>, String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    db::list_clipboard_items(&conn)
}

#[tauri::command]
fn get_clipboard_paused(app: AppHandle) -> bool {
    app.state::<AppState>().clipboard_paused.load(Ordering::Relaxed)
}

#[tauri::command]
fn set_clipboard_paused(app: AppHandle, paused: bool) -> Result<bool, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::set_setting(&conn, "clipboard_paused", if paused { "1" } else { "0" })?;
    }
    state.clipboard_paused.store(paused, Ordering::Relaxed);
    let _ = app.emit("clipboard-pause-changed", paused);
    Ok(paused)
}

#[tauri::command]
fn pin_clipboard_item(app: AppHandle, id: String, pinned: bool) -> Result<Vec<ClipboardItemDto>, String> {
    let state = app.state::<AppState>();
    let items = {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::set_clipboard_pinned(&conn, &id, pinned)?
    };
    let _ = app.emit("clipboard-updated", &items);
    Ok(items)
}

#[tauri::command]
fn clear_clipboard(app: AppHandle, mode: String) -> Result<Vec<ClipboardItemDto>, String> {
    let state = app.state::<AppState>();
    let items = {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        let removed = db::clear_clipboard(&conn, &mode)?;
        for path in removed {
            let _ = std::fs::remove_file(path);
        }
        db::list_clipboard_items(&conn)?
    };
    let _ = app.emit("clipboard-updated", &items);
    Ok(items)
}

#[tauri::command]
fn copy_clipboard_item(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let item = {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::get_clipboard_item(&conn, &id)?.ok_or_else(|| "剪切板记录不存在。".to_string())?
    };
    clipboard::write_back(&app, &item)
}

#[tauri::command]
async fn get_clipboard_preview(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let (item, data_dir) = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        let item = db::get_clipboard_item(&conn, &id)?.ok_or("剪切板记录不存在")?;
        (item, state.data_dir.clone())
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || preview::image_bytes(&item, &data_dir))
        .await.map_err(|error| error.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn open_clipboard_preview(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let item = {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::get_clipboard_item(&conn, &id)?.ok_or("剪切板记录不存在")?
    };
    let path = preview::image_path(&item, &state.data_dir)?;
    Command::new("/usr/bin/qlmanage").arg("-p").arg(path)
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null())
        .spawn().map_err(|error| format!("无法打开系统预览：{error}"))?;
    Ok(())
}

#[tauri::command]
fn open_file(path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err("文件已不存在，可能已被移动或删除。".to_string());
    }
    Command::new("open")
        .args(["-R", &path])
        .status()
        .map_err(|error| format!("打开失败：{error}"))?;
    Ok(())
}

#[tauri::command]
fn get_ignored_projects(app: AppHandle) -> Result<Vec<IgnoredProjectDto>, String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    db::list_ignored_projects(&conn)
}

#[tauri::command]
fn delete_ignored_project(app: AppHandle, id: String) -> Result<Vec<IgnoredProjectDto>, String> {
    let state = app.state::<AppState>();
    if process::is_active(&state.runtime, &id) {
        return Err("请先停止项目服务再删除记录。".to_string());
    }
    let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
    db::delete_ignored_project(&conn, &id)?;
    db::list_ignored_projects(&conn)
}

#[tauri::command]
fn restore_project(app: AppHandle, id: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::restore_ignored_project(&conn, &id)?;
    }
    project_dtos(&app)
}

#[derive(Default)]
struct RequestedMainView(Mutex<Option<String>>);

#[tauri::command]
fn get_requested_main_view(state: tauri::State<'_, RequestedMainView>) -> Option<String> {
    state.0.lock().unwrap().clone()
}

#[tauri::command]
fn show_main_window(app: AppHandle, view: Option<String>) -> Result<(), String> {
    let view = view.unwrap_or_else(|| "projects".into());
    // The webview can still be starting when macOS opens a delivered notification.
    *app.state::<RequestedMainView>().0.lock().unwrap() = Some(view.clone());
    if let Some(window) = app.get_webview_window("main") {
        let _ = app.emit_to("main", "navigate-to", view);
        window.show().map_err(|error| error.to_string())?;
        window.unminimize().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn hide_quick_window(app: AppHandle) -> Result<(), String> {
    panel::hide(&app);
    Ok(())
}

#[tauri::command]
fn resize_quick_window(window: tauri::WebviewWindow, height: u32) -> Result<(), String> {
    panel::resize(&window, height)
}

#[tauri::command]
fn open_data_dir(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    Command::new("open")
        .arg(&state.data_dir)
        .status()
        .map_err(|error| format!("打开数据目录失败：{error}"))?;
    Ok(())
}

/// 把备忘录写成本地 Markdown 文件；只写入应用数据目录，不触碰用户其他位置。
#[tauri::command]
fn save_memo_markdown(app: AppHandle, title: String, content: String) -> Result<String, String> {
    let state = app.state::<AppState>();
    let dir = state.data_dir.join("memos");
    std::fs::create_dir_all(&dir).map_err(|error| format!("无法创建备忘录目录：{error}"))?;
    let path = dir.join(memo_file_name(&title));
    std::fs::write(&path, content).map_err(|error| format!("写入备忘录失败：{error}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 将前端工具生成的 PDF（Base64 编码）写入用户通过系统保存对话框选择的路径。
#[tauri::command]
async fn save_pdf_file(path: String, base64: String) -> Result<String, String> {
    let target = tool_files::validate_save_path(path.trim())?;
    let bytes = decode_base64(&base64)?;
    if !bytes.starts_with(b"%PDF-") {
        return Err("生成的数据不是有效的 PDF 文档".to_string());
    }
    let output_path = target.to_string_lossy().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(&target, &bytes).map_err(|error| format!("保存 PDF 失败：{error}"))?;
        Ok::<String, String>(output_path)
    })
    .await
    .map_err(|error| format!("保存 PDF 任务异常：{error}"))?
}

/// 保存 PNG 到系统保存弹窗确认的路径。
#[tauri::command]
async fn save_merged_image(path: String, base64: String) -> Result<String, String> {
    if base64.len() > 96 * 1024 * 1024 {
        return Err("导出的图片文件过大".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode_base64(&base64).map_err(|_| "无法读取导出的图片数据".to_string())?;
        tool_files::write_merged_image(&path, &bytes)
    })
    .await
    .map_err(|error| format!("保存图片任务异常：{error}"))?
}

#[tauri::command]
async fn read_tool_image(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || tool_files::read_merge_image(Path::new(&path)))
        .await
        .map_err(|error| format!("读取图片任务异常：{error}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolLocalFileDto {
    name: String,
    mime: String,
    base64: String,
}

const MAX_TOOL_DROP_FILE_BYTES: u64 = 50 * 1024 * 1024;

/// 只读加载用户通过 Finder 拖放进工具集的本地文件，绝不修改原文件。
#[tauri::command]
async fn read_tool_files(paths: Vec<String>) -> Result<Vec<ToolLocalFileDto>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut results = Vec::new();
        for raw in paths {
            let path = PathBuf::from(raw.trim());
            if !path.is_file() {
                continue;
            }
            let name = path
                .file_name()
                .and_then(|v| v.to_str())
                .unwrap_or("未命名文件")
                .to_string();
            let ext = path
                .extension()
                .and_then(|v| v.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            let mime = match ext.as_str() {
                "pdf" => "application/pdf",
                "ofd" => "application/ofd",
                "png" => "image/png",
                "jpg" | "jpeg" | "jpe" | "jfif" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                "bmp" => "image/bmp",
                "avif" => "image/avif",
                "svg" => "image/svg+xml",
                _ => "application/octet-stream",
            };
            let meta = std::fs::metadata(&path)
                .map_err(|error| format!("无法读取文件信息「{name}」：{error}"))?;
            if meta.len() > MAX_TOOL_DROP_FILE_BYTES {
                return Err(format!("文件「{name}」超过 50 MiB，请压缩后再试"));
            }
            let bytes = std::fs::read(&path)
                .map_err(|error| format!("无法读取文件「{name}」：{error}"))?;
            results.push(ToolLocalFileDto {
                name,
                mime: mime.to_string(),
                base64: encode_base64(&bytes),
            });
        }
        Ok::<Vec<ToolLocalFileDto>, String>(results)
    })
    .await
    .map_err(|error| format!("读取拖放文件任务异常：{error}"))?
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// 读取当前系统已配置的打印机列表。
#[tauri::command]
async fn list_printers() -> Result<Vec<printer::PrinterInfoDto>, String> {
    tauri::async_runtime::spawn_blocking(printer::list_printers)
        .await
        .map_err(|error| format!("读取打印机列表任务异常：{error}"))?
}

/// 读取指定打印机的真实硬件能力（纸张尺寸、彩色支持、自动双面）。
#[tauri::command]
async fn get_printer_capabilities(printer: String) -> Result<printer::PrinterCapabilitiesDto, String> {
    tauri::async_runtime::spawn_blocking(move || printer::get_printer_capabilities(&printer))
        .await
        .map_err(|error| format!("读取打印机能力任务异常：{error}"))?
}

/// 将前端合并好的 PDF（Base64）按用户配置提交到系统打印队列。
#[tauri::command]
async fn print_pdf_file(base64: String, options: printer::PrintPdfOptions) -> Result<String, String> {
    let bytes = decode_base64(&base64)?;
    tauri::async_runtime::spawn_blocking(move || printer::print_pdf_bytes(&bytes, options))
        .await
        .map_err(|error| format!("打印任务异常：{error}"))?
}

/// 使用 macOS 系统 Vision 框架离线识别图片文本，供前端发票金额统计使用。
#[tauri::command]
async fn ocr_image_text(base64: String) -> Result<String, String> {
    let bytes = decode_base64(&base64)?;
    tauri::async_runtime::spawn_blocking(move || ocr::recognize_image_text(&bytes))
        .await
        .map_err(|error| format!("本地 OCR 任务异常：{error}"))?
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|byte| !byte.is_ascii_whitespace())
        .collect();
    if clean.is_empty() || clean.len() % 4 != 0 {
        return Err("PDF Base64 数据长度无效".to_string());
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks_exact(4) {
        let mut vals = [0u8; 4];
        let mut pad = 0usize;
        for (i, &ch) in chunk.iter().enumerate() {
            if ch == b'=' {
                if i < 2 || (i == 2 && chunk[3] != b'=') {
                    return Err("PDF Base64 填充无效".to_string());
                }
                pad += 1;
                vals[i] = 0;
            } else if pad > 0 {
                return Err("PDF Base64 填充位置无效".to_string());
            } else {
                vals[i] = match ch {
                    b'A'..=b'Z' => ch - b'A',
                    b'a'..=b'z' => ch - b'a' + 26,
                    b'0'..=b'9' => ch - b'0' + 52,
                    b'+' => 62,
                    b'/' => 63,
                    _ => return Err("PDF Base64 字符无效".to_string()),
                };
            }
        }
        out.push((vals[0] << 2) | (vals[1] >> 4));
        if pad < 2 {
            out.push((vals[1] << 4) | (vals[2] >> 2));
        }
        if pad == 0 {
            out.push((vals[2] << 6) | vals[3]);
        }
    }
    Ok(out)
}

fn memo_file_name(title: &str) -> String {
    let cleaned: String = title
        .trim()
        .chars()
        .map(|ch| match ch {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            ch => ch,
        })
        .collect();
    let short: String = cleaned.chars().take(48).collect();
    let short = short.trim();
    if short.is_empty() { "未命名备忘录.md".to_string() } else { format!("{short}.md") }
}

/// 菜单栏图标：未展开时用中空描边版，展开悬浮面板时用实体版。
/// 传入 @2x 图标，macOS 会把 NSImage 固定为 18pt 高，Retina 下依然清晰。
fn tray_icon(active: bool) -> Option<tauri::image::Image<'static>> {
    let bytes: &'static [u8] = if active {
        include_bytes!("../icons/tray-icon-active@2x.png")
    } else {
        include_bytes!("../icons/tray-icon@2x.png")
    };
    tauri::image::Image::from_bytes(bytes).ok()
}

fn set_tray_state(app: &AppHandle, active: bool) {
    let Some(tray) = app.tray_by_id("dockyard-tray") else { return };
    if let Some(icon) = tray_icon(active) {
        // set_icon 会清掉 template 标志，这里一次调用同时设置图标与模板模式。
        let _ = tray.set_icon_with_as_template(Some(icon), true);
    }
}

fn toggle_quick_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("quick") else { return };
    if window.is_visible().unwrap_or(false) {
        panel::hide(app);
        return;
    }
    if let Err(error) = panel::position(app) {
        eprintln!("无法定位快捷面板：{error}");
        return;
    }
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit("quick-opened", ());
    set_tray_state(app, true);
}

#[tauri::command]
fn copy_text(text: String) -> Result<(), String> {
    use std::io::Write;
    use std::process::Stdio;
    let mut child = Command::new("/usr/bin/pbcopy").stdin(Stdio::piped())
        .spawn().map_err(|error| format!("无法访问系统剪切板：{error}"))?;
    child.stdin.take().ok_or("无法写入系统剪切板")?
        .write_all(text.as_bytes()).map_err(|error| error.to_string())?;
    if child.wait().map_err(|error| error.to_string())?.success() { Ok(()) }
    else { Err("复制失败".to_string()) }
}

/// 统一配置 SQLite 连接：WAL 降低读写互斥，busy_timeout 让主连接、
/// 启动扫描连接与剪贴板 watcher 的并发写不再立即报 SQLITE_BUSY，
/// foreign_keys 让 project_commands → projects 的外键约束真正生效。
/// journal_mode 是数据库级持久设置，其余 PRAGMA 对每条连接都需要执行。
fn configure_db(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA busy_timeout = 5000;
         PRAGMA foreign_keys = ON;",
    )
    .map_err(|error| format!("无法配置数据库连接：{error}"))?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(RequestedMainView::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| format!("无法解析应用数据目录：{error}"))?;
            std::fs::create_dir_all(&data_dir)
                .map_err(|error| format!("无法创建应用数据目录：{error}"))?;
            std::fs::create_dir_all(clipboard::clipboard_image_dir(&data_dir))
                .map_err(|error| format!("无法创建剪切板图片目录：{error}"))?;
            let db_path = data_dir.join("dockyard.db");
            let conn = Connection::open(&db_path)
                .map_err(|error| format!("无法打开数据库 {}：{error}", db_path.display()))?;
            configure_db(&conn)?;
            db::init_schema(&conn)?;
            reminders::init(&conn)?;
            app.manage(reminders::AlertState::default());
            let saved_theme = db::get_setting(&conn, "theme")?
                .filter(|value| ["light", "dark", "system"].contains(&value.as_str()));
            let theme_script = format!("window.__DOCKYARD_THEME__ = {};", serde_json::to_string(&saved_theme)?);
            let paused = db::get_setting(&conn, "clipboard_paused")?
                .map(|value| value == "1")
                .unwrap_or(false);
            let paused_flag = Arc::new(AtomicBool::new(paused));
            let conn_for_scan = Connection::open(&db_path)
                .map_err(|error| format!("无法初始化扫描连接：{error}"))?;
            configure_db(&conn_for_scan)?;
            let clipboard_state = clipboard::ClipboardState {
                paused: paused_flag.clone(),
                db_path: db_path.clone(),
                data_dir: data_dir.clone(),
            };
            let runtime = Arc::new(RuntimeState::default());
            let yarn_cli = app.path().resource_dir().ok()
                .map(|dir| dir.join("tools/yarn/lib/cli.js"))
                .filter(|path| path.is_file())
                .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../node_modules/yarn/lib/cli.js"));
            process::set_yarn_cli(&runtime, yarn_cli);
            app.manage(AppState {
                db: Mutex::new(conn),
                runtime,
                services: Arc::new(Mutex::new(services::ServiceManager::default())),
                overview_sampler: telemetry::OverviewSampler::default(),
                clipboard_paused: paused_flag,
                data_dir: data_dir.clone(),
            });
            // 扫描完成后让所有窗口重新读取结果，慢目录也能在首帧之后补齐。
            let scan_app = app.handle().clone();
            std::thread::spawn(move || {
                match scanner::scan_all(&conn_for_scan) {
                    Ok(_) => { let _ = scan_app.emit("projects-updated", ()); }
                    Err(error) => { let _ = scan_app.emit("projects-scan-failed", error); }
                }
            });
            // 剪切板监听：轮询 NSPasteboard changeCount，读取统一分发到主线程。
            clipboard::start_watcher(app.handle().clone(), clipboard_state);

            // Apply the saved appearance before the page runs. The main window is
            // created hidden: launch only adds the menu bar icon.
            tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .initialization_script(&theme_script)
                .build()?;

            // 菜单栏悬浮面板窗口：无边框、置顶、默认隐藏。
            let quick = tauri::WebviewWindowBuilder::new(
                app,
                "quick",
                WebviewUrl::App("index.html?panel=1".into()),
            )
            .title("Dockyard 快捷面板")
            .inner_size(panel::WIDTH, panel::HEIGHT)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::utils::config::Color(0, 0, 0, 0))
            .initialization_script(&theme_script)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .visible(false)
            .build()?;
            let _ = quick;

            // 右键菜单保留主窗口与退出；左键点击弹出悬浮面板。
            let show_item = tauri::menu::MenuItemBuilder::with_id("show", "打开主窗口").build(app)?;
            let panel_item = tauri::menu::MenuItemBuilder::with_id("panel", "打开快捷面板").build(app)?;
            let reminders_item = tauri::menu::MenuItemBuilder::with_id("reminders", "通知提醒").build(app)?;
            let quit_item = tauri::menu::MenuItemBuilder::with_id("quit", "退出 Dockyard").build(app)?;
            let menu = tauri::menu::MenuBuilder::new(app)
                .item(&panel_item)
                .item(&show_item)
                .item(&reminders_item)
                .separator()
                .item(&quit_item)
                .build()?;
            let tray_icon = tray_icon(false)
                .ok_or_else(|| "无法加载菜单栏图标".to_string())?;
            let last_toggle = Arc::new(Mutex::new(Instant::now() - std::time::Duration::from_secs(2)));
            tauri::tray::TrayIconBuilder::with_id("dockyard-tray")
                .icon(tray_icon)
                .icon_as_template(true)
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event({
                    let last_toggle = last_toggle.clone();
                    move |app, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Down,
                            ..
                        } = event
                        {
                            let mut last = last_toggle.lock().unwrap();
                            if last.elapsed() > std::time::Duration::from_millis(350) {
                                *last = Instant::now();
                                toggle_quick_window(app.app_handle());
                            }
                        }
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "panel" => {
                        toggle_quick_window(app);
                    },
                    "show" => {
                        let _ = show_main_window(app.clone(), None);
                    }
                    "reminders" => {
                        let _ = show_main_window(app.clone(), Some("reminders".into()));
                    }
                    "quit" => {
                        let state = app.state::<AppState>();
                        if process::has_active_processes(&state.runtime) {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = app.emit("quit-requested", ());
                            }
                        } else {
                            app.exit(0);
                        }
                    }
                    _ => {}
                })
                .build(app)?;
            panel::start_monitoring(app.handle().clone())?;
            reminders::start(app.handle().clone());
            if let Some(view) = get_requested_main_view(app.state::<RequestedMainView>()) {
                show_main_window(app.handle().clone(), Some(view))?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            get_overview_telemetry,
            get_proxy_apps_status,
            launch_proxy_app,
            quit_proxy_app,
            restart_proxy_app,
            get_magpie_config,
            set_magpie_config,
            fetch_magpie_quotas,
            scan_services,
            stop_service,
            get_project_scripts,
            save_quick_command,
            delete_quick_command,
            run_quick_command,
            get_theme,
            set_theme,
            scan_all_projects,
            add_scan_root,
            add_project,
            save_run_command,
            get_ai_settings,
            set_ai_api_key,
            clear_ai_api_key,
            ai_suggest_commands,
            rename_project,
            pin_project,
            remove_project,
            start_project,
            stop_project,
            restart_project,
            get_project_logs,
            clear_project_logs,
            open_project,
            open_url,
            quit_app,
            get_clipboard_items,
            get_clipboard_paused,
            set_clipboard_paused,
            pin_clipboard_item,
            clear_clipboard,
            copy_clipboard_item,
            get_clipboard_preview,
            open_clipboard_preview,
            open_file,
            get_ignored_projects,
            delete_ignored_project,
            restore_project,
            show_main_window,
            get_requested_main_view,
            hide_quick_window,
            resize_quick_window,
            open_data_dir,
            copy_text,
            save_memo_markdown,
            save_pdf_file,
            save_merged_image,
            ocr_image_text,
            read_tool_files,
            read_tool_image,
            list_printers,
            get_printer_capabilities,
            print_pdf_file,
            reminders::get_reminders,
            reminders::preview_reminder,
            reminders::save_reminder,
            reminders::delete_reminder,
            reminders::test_reminder,
            reminders::reminder_notification_status,
        ])
        .on_window_event(|window, event| {
            if window.label() == "quick" && matches!(event, tauri::WindowEvent::Focused(false)) {
                panel::hide(window.app_handle());
            }
            // 关闭主窗口只隐藏，不退出应用；通过菜单栏“退出”才真正退出。
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Dockyard");

    // macOS may deliver the click during launch, before Tauri creates the main webview.
    #[cfg(target_os = "macos")]
    reminders::init_notifications(app.handle().clone());
    app.run(|app, event| {
        // 启动后仅驻留菜单栏；点击 Dock 图标时没有可见窗口，按系统惯例打开主窗口。
        if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = event {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ProcessLogEvent, ProcessStateEvent};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    #[derive(Clone, Default)]
    struct TestEvents {
        logs: Arc<Mutex<Vec<ProcessLogEvent>>>,
    }

    impl process::ProcessEvents for TestEvents {
        fn send_log(&self, event: ProcessLogEvent) {
            self.logs.lock().unwrap().push(event);
        }
        fn send_state(&self, _event: ProcessStateEvent) {}
    }

    // Assertions may fail while a server is running. Always clean up only this
    // test's managed roots, including on unwind, so retries cannot inherit ports.
    struct ManagedFixtureGuard {
        runtime: Arc<RuntimeState>,
        events: TestEvents,
    }

    impl Drop for ManagedFixtureGuard {
        fn drop(&mut self) {
            let _ = process::stop_all_and_wait(self.events.clone(), self.runtime.clone());
        }
    }

    fn fixture_projects(source: &Path, target: &Path) {
        std::fs::create_dir_all(target.join("demo-web/node_modules/.bin")).unwrap();
        std::fs::copy(source.join("demo-web/package.json"), target.join("demo-web/package.json")).unwrap();
        std::fs::copy(source.join("demo-web/server.js"), target.join("demo-web/server.js")).unwrap();
        std::fs::create_dir_all(target.join("no-deps/node_modules")).unwrap();
        std::fs::copy(source.join("no-deps/package.json"), target.join("no-deps/package.json")).unwrap();
        std::fs::create_dir_all(target.join("deep/nested-project/node_modules/x")).unwrap();
        std::fs::copy(
            source.join("deep/nested-project/package.json"),
            target.join("deep/nested-project/package.json"),
        )
        .unwrap();
    }

    #[test]
    fn scan_fixtures_then_run_and_stop_real_server() {
        let temp = tempfile::tempdir().unwrap();
        let workspace = temp.path().join("workspace");
        fixture_projects(Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/workspace").as_path(), &workspace);

        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        db::add_scan_root(&conn, &workspace).unwrap();
        scanner::scan_all(&conn).unwrap();

        let projects = db::list_project_records(&conn).unwrap();
        assert_eq!(projects.len(), 2, "只应发现根目录直接子级中的两个候选项目");
        let web = projects.iter().find(|project| project.name == "demo-web").unwrap();
        let no_deps = projects.iter().find(|project| project.name == "no-deps").unwrap();
        assert!(web.runnable && !web.manual);
        assert!(!no_deps.runnable && no_deps.issue.is_some());

        let events = TestEvents::default();
        let runtime = Arc::new(RuntimeState::default());
        let _cleanup = ManagedFixtureGuard { runtime: runtime.clone(), events: events.clone() };
        process::start(events.clone(), runtime.clone(), web.clone()).unwrap();

        let deadline = Instant::now() + Duration::from_secs(10);
        let mut ready = false;
        while Instant::now() < deadline {
            if events.logs.lock().unwrap().iter().any(|line| line.text.contains("4399")) {
                ready = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(ready, "demo-web 未在超时内启动");

        let response = Command::new("curl")
            .args(["-sf", "--max-time", "3", "http://localhost:4399"])
            .output()
            .unwrap();
        assert!(response.status.success(), "托管服务应可访问");
        assert!(String::from_utf8_lossy(&response.stdout).contains("Dockyard"));

        let port_deadline = Instant::now() + Duration::from_secs(8);
        while process::snapshot(&runtime, &web.id).1 != Some(4399) {
            assert!(Instant::now() < port_deadline, "端口检测超时");
            std::thread::sleep(Duration::from_millis(200));
        }

        let mut service_manager = services::ServiceManager::default();
        let discovered = service_manager.scan(&process::managed_roots(&runtime)).unwrap();
        let managed_listener = discovered.services.iter().find(|service| {
            service.source == "app" && service.endpoints.iter().any(|endpoint| endpoint.port == 4399)
        }).expect("真实系统扫描应关联 App 的实际监听子进程");
        assert!(managed_listener.can_stop);
        assert_eq!(managed_listener.directory.as_deref(), workspace.join("demo-web").canonicalize().unwrap().to_str());

        process::stop(events, runtime.clone(), &web.id).unwrap();
        let stop_deadline = Instant::now() + Duration::from_secs(8);
        while process::is_active(&runtime, &web.id) {
            assert!(Instant::now() < stop_deadline, "服务未在超时内停止");
            std::thread::sleep(Duration::from_millis(100));
        }
        let stopped = Command::new("curl")
            .args(["-sf", "--max-time", "2", "http://localhost:4399"])
            .output()
            .unwrap();
        assert!(!stopped.status.success(), "停止后服务不应再响应");
    }

    #[test]
    fn decodes_base64() {
        assert_eq!(decode_base64("JVBERi0xLjQK").unwrap(), b"%PDF-1.4\n");
        assert_eq!(decode_base64("TQ==").unwrap(), b"M");
        assert!(decode_base64("").is_err());
        assert!(decode_base64("ABC").is_err());
        assert!(decode_base64("A=AA").is_err());

    }
}
