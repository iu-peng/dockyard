mod clipboard;
mod db;
mod models;
mod process;
mod project_commands;
mod preview;
mod scanner;
mod services;

use models::{BootstrapDto, ClipboardItemDto, IgnoredProjectDto, ProjectDto};
use process::RuntimeState;
use rusqlite::Connection;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, Position, WebviewUrl};

struct AppState {
    db: Mutex<Connection>,
    runtime: Arc<RuntimeState>,
    services: Arc<Mutex<services::ServiceManager>>,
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
fn start_project(app: AppHandle, id: String) -> Result<(), String> {
    let record = project_record(&app, &id)?;
    let state = app.state::<AppState>();
    process::start(app.clone(), state.runtime.clone(), record)
}

#[tauri::command]
fn stop_project(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    process::stop(app.clone(), state.runtime.clone(), &id)
}

#[tauri::command]
fn restart_project(app: AppHandle, id: String) -> Result<(), String> {
    let mut record = project_record(&app, &id)?;
    let state = app.state::<AppState>();
    if let Some(command) = process::last_command(&state.runtime, &id) {
        record.command = command;
        record.runnable = true;
    }
    process::restart(app.clone(), state.runtime.clone(), record)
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
fn quit_app(app: AppHandle, mode: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    if mode == "stopped" {
        process::stop_all_and_wait(app.clone(), state.runtime.clone())?;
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
fn restore_project(app: AppHandle, id: String) -> Result<Vec<ProjectDto>, String> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::restore_ignored_project(&conn, &id)?;
    }
    project_dtos(&app)
}

#[tauri::command]
fn show_main_window(app: AppHandle, view: Option<String>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit("navigate-to", view.unwrap_or_else(|| "projects".to_string()));
    Ok(())
}

#[tauri::command]
fn hide_quick_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("quick") {
        let _ = window.hide();
    }
    Ok(())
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

// 悬浮面板的尺寸（逻辑点）。与前端 styles/panel.css 中的窗口尺寸保持一致。
const PANEL_WIDTH: f64 = 340.0;
const PANEL_HEIGHT: f64 = 540.0;
/// 面板顶部与菜单栏图标下沿之间的间距（逻辑点）。
const PANEL_GAP: f64 = 4.0;

/// 图标所在显示器的逻辑坐标范围（左上原点，全局逻辑点）。
///
/// tao 的窗口坐标约定：原点是主屏左上角、y 向下增长。
/// tray-icon 在 macOS 上返回的图标矩形同样是「物理像素 + 左上原点」，
/// 除以主屏缩放系数即可换算到同一套逻辑坐标。
struct DisplayBounds {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

/// 悬浮面板位置：水平居中于状态栏图标，顶部贴图标下沿。
///
/// 全部使用逻辑点计算，与显示器的物理缩放解耦。
fn panel_origin(icon_x: f64, icon_y: f64, icon_width: f64, icon_height: f64) -> (f64, f64) {
    let x = icon_x + icon_width / 2.0 - PANEL_WIDTH / 2.0;
    let y = icon_y + icon_height + PANEL_GAP;
    (x, y)
}

/// 把面板夹进图标所在显示器的范围内。
///
/// 不做这一步的话，图标贴近屏幕右缘时小窗会有一半悬在屏幕外；
/// macOS 随后可能把它挪到另一块屏，面板落到「别处」且下次落点继续偏移。
fn clamp_to_display(x: f64, y: f64, bounds: &DisplayBounds) -> (f64, f64) {
    // 水平：优先居中于图标；靠边时贴住屏幕边缘，绝不越出左右边界。
    let max_x = (bounds.right - PANEL_WIDTH).max(bounds.left);
    let x = x.clamp(bounds.left, max_x);
    // 垂直：贴图标下沿；屏幕不够高时保证底部不出界。
    let max_y = (bounds.bottom - PANEL_HEIGHT).max(bounds.top);
    let y = y.clamp(bounds.top, max_y);
    (x, y)
}

/// 找出横坐标落在给定位置上的显示器，返回其逻辑坐标范围。
fn display_bounds(app: &AppHandle, icon_x: f64) -> Option<DisplayBounds> {
    let monitors = app.available_monitors().ok()?;
    for monitor in monitors {
        let scale = monitor.scale_factor();
        let position = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        let bounds = DisplayBounds {
            left: position.x,
            top: position.y,
            right: position.x + size.width,
            bottom: position.y + size.height,
        };
        if icon_x >= bounds.left && icon_x < bounds.right {
            return Some(bounds);
        }
    }
    None
}

/// 主屏（菜单栏所在屏）的逻辑坐标范围。
fn primary_display_bounds(app: &AppHandle) -> Option<DisplayBounds> {
    let monitor = app.primary_monitor().ok().flatten()?;
    let scale = monitor.scale_factor();
    let position = monitor.position().to_logical::<f64>(scale);
    let size = monitor.size().to_logical::<f64>(scale);
    Some(DisplayBounds {
        left: position.x,
        top: position.y,
        right: position.x + size.width,
        bottom: position.y + size.height,
    })
}

/// 菜单栏所在主屏的缩放系数。
///
/// tray-icon 用 `CGMainDisplayID()` 的像素高度翻转坐标轴，
/// 换算回逻辑点时必须用同一个基准，否则纵向落点会整体偏移。
fn menu_bar_scale(app: &AppHandle) -> f64 {
    app.primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| monitor.scale_factor())
        .unwrap_or(1.0)
}

/// 把悬浮面板移到状态栏图标正下方。
///
/// 关键点：下发的是**逻辑坐标**。tao 对 `Position::Logical` 不做任何缩放，
/// 面板此刻挂在哪块屏、用什么缩放系数都不会影响落点。
/// 之前下发物理坐标时，tao 会用面板当前所在屏的缩放系数反算，
/// 面板一旦被系统挪到缩放系数不同的屏幕，下一次落点就会继续放大偏差。
fn position_quick_window(app: &AppHandle, fallback: Option<tauri::Rect>) {
    let Some(window) = app.get_webview_window("quick") else { return };
    // 实时查询图标矩形：点击事件里的 rect 可能已经过时，查询更可靠。
    let rect = app
        .tray_by_id("dockyard-tray")
        .and_then(|tray| tray.rect().ok().flatten())
        .or(fallback);

    let scale = menu_bar_scale(app);
    let (x, y) = match rect {
        Some(rect) => {
            let icon = rect.position.to_logical::<f64>(scale);
            let size = rect.size.to_logical::<f64>(scale);
            let (x, y) = panel_origin(icon.x, icon.y, size.width, size.height);
            match display_bounds(app, icon.x) {
                Some(bounds) => clamp_to_display(x, y, &bounds),
                None => (x, y),
            }
        }
        // 读不到图标矩形时不能就此罢手：那会让面板停在系统给的默认位置（屏幕正中）。
        // 退而求其次，贴到主屏菜单栏右端，至少仍在状态栏附近。
        None => match primary_display_bounds(app) {
            Some(bounds) => {
                let x = (bounds.right - PANEL_WIDTH).max(bounds.left);
                (x, bounds.top + PANEL_GAP)
            }
            None => (0.0, 0.0),
        },
    };

    let _ = window.set_position(Position::Logical(LogicalPosition {
        x: x.round(),
        y: y.round(),
    }));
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

fn toggle_quick_window(app: &AppHandle, rect: Option<tauri::Rect>) {
    let Some(window) = app.get_webview_window("quick") else { return };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
        set_tray_state(app, false);
        return;
    }
    position_quick_window(app, rect);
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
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
            db::init_schema(&conn)?;
            let saved_theme = db::get_setting(&conn, "theme")?
                .filter(|value| ["light", "dark", "system"].contains(&value.as_str()));
            let theme_script = format!("window.__DOCKYARD_THEME__ = {};", serde_json::to_string(&saved_theme)?);
            let paused = db::get_setting(&conn, "clipboard_paused")?
                .map(|value| value == "1")
                .unwrap_or(false);
            let paused_flag = Arc::new(AtomicBool::new(paused));
            let conn_for_scan = Connection::open(&db_path)
                .map_err(|error| format!("无法初始化扫描连接：{error}"))?;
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
                clipboard_paused: paused_flag,
                data_dir: data_dir.clone(),
            });
            // 启动扫描异步执行，不阻塞窗口展示。
            std::thread::spawn(move || {
                let _ = scanner::scan_all(&conn_for_scan);
            });
            // 剪切板监听：轮询 NSPasteboard changeCount，读取统一分发到主线程。
            clipboard::start_watcher(app.handle().clone(), clipboard_state);

            // Apply the saved appearance before the page runs. The frontend shows
            // the main window only after its first themed frame is ready.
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
            .inner_size(340.0, 540.0)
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
            let quit_item = tauri::menu::MenuItemBuilder::with_id("quit", "退出 Dockyard").build(app)?;
            let menu = tauri::menu::MenuBuilder::new(app)
                .item(&panel_item)
                .item(&show_item)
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
                            rect, ..
                        } = event
                        {
                            let mut last = last_toggle.lock().unwrap();
                            if last.elapsed() > std::time::Duration::from_millis(350) {
                                *last = Instant::now();
                                toggle_quick_window(app.app_handle(), Some(rect));
                            }
                        }
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "panel" => {
                        // 图标矩形取不到时也要能打开：定位逻辑会再次实时查询。
                        let rect = app
                            .tray_by_id("dockyard-tray")
                            .and_then(|tray| tray.rect().ok().flatten());
                        toggle_quick_window(app, rect);
                    },
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                        let _ = app.emit("navigate-to", "projects".to_string());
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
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
            restore_project,
            show_main_window,
            hide_quick_window,
            open_data_dir,
            copy_text,
            save_memo_markdown,
        ])
        .on_window_event(|window, event| {
            if window.label() == "quick" && matches!(event, tauri::WindowEvent::Focused(false)) {
                let _ = window.hide();
                // 悬浮面板收起后菜单栏图标回到未展开的描边态。
                set_tray_state(window.app_handle(), false);
            }
            // 关闭主窗口只隐藏，不退出应用；通过菜单栏“退出”才真正退出。
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Dockyard");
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
    fn quick_panel_anchors_to_tray_icon() {
        // 图标居中：窗口水平居中于图标，顶部贴图标下沿（逻辑点，与缩放无关）。
        assert_eq!(panel_origin(1160.0, 0.0, 24.0, 24.0), (1002.0, 28.0));
        // 图标靠左：仍然居中于图标，交给 clamp 决定是否贴边。
        assert_eq!(panel_origin(60.0, 0.0, 24.0, 24.0), (-98.0, 28.0));
        // 1x 屏结果相同：逻辑坐标不随物理缩放变化。
        assert_eq!(panel_origin(300.0, 0.0, 17.0, 17.0), (138.5, 21.0));
    }

    #[test]
    fn quick_panel_stays_inside_the_icon_display() {
        let main = DisplayBounds { left: 0.0, top: 0.0, right: 1440.0, bottom: 900.0 };

        // 图标贴近右缘：居中后会越界，夹回屏幕内并贴住右边缘。
        let (x, y) = panel_origin(1392.0, 0.0, 24.0, 24.0);
        let (x, y) = clamp_to_display(x, y, &main);
        assert_eq!((x, y), (1100.0, 28.0));
        assert!(x + PANEL_WIDTH <= main.right, "面板不能超出屏幕右边界");

        // 图标贴近左缘：贴住左边缘。
        let (x, y) = panel_origin(12.0, 0.0, 24.0, 24.0);
        let (x, y) = clamp_to_display(x, y, &main);
        assert_eq!((x, y), (0.0, 28.0));

        // 屏幕在图标左侧（第二块显示器）：使用该屏自己的边界，而不是主屏的。
        let left_screen = DisplayBounds { left: -1920.0, top: 0.0, right: 0.0, bottom: 1080.0 };
        let (x, y) = panel_origin(-100.0, 0.0, 24.0, 24.0);
        let (x, y) = clamp_to_display(x, y, &left_screen);
        assert_eq!((x, y), (-340.0, 28.0));

        // 屏幕不够高时，底部不出界。
        let short = DisplayBounds { left: 0.0, top: 0.0, right: 1440.0, bottom: 600.0 };
        let (x, y) = panel_origin(700.0, 100.0, 24.0, 24.0);
        let (_, y) = clamp_to_display(x, y, &short);
        assert_eq!(y, 60.0);
        assert!(y + PANEL_HEIGHT <= short.bottom, "面板底部不能超出屏幕");

        // 面板比屏幕还高时只能贴住顶部，保证顶部可见。
        let tiny = DisplayBounds { left: 0.0, top: 0.0, right: 1440.0, bottom: 400.0 };
        let (x, y) = panel_origin(700.0, 0.0, 24.0, 24.0);
        let (_, y) = clamp_to_display(x, y, &tiny);
        assert_eq!(y, 0.0);
    }

    #[test]
    fn quick_panel_falls_back_to_the_menu_bar_corner() {
        // 读不到图标矩形时的兜底落点：主屏菜单栏右端，而不是系统给的默认位置（屏幕正中）。
        let main = DisplayBounds { left: 0.0, top: 0.0, right: 1440.0, bottom: 900.0 };
        let x = (main.right - PANEL_WIDTH).max(main.left);
        assert_eq!((x, main.top + PANEL_GAP), (1100.0, 4.0));
        assert!(x + PANEL_WIDTH <= main.right, "兜底落点也不能超出屏幕");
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
}
