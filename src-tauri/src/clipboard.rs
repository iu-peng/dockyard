use crate::db;
use crate::models::ClipboardItemDto;
use objc2::rc::autoreleasepool;
use objc2_app_kit::{
    NSRunningApplication, NSWorkspace, NSPasteboard, NSPasteboardTypeFileURL,
    NSPasteboardTypePNG, NSPasteboardTypeString, NSPasteboardTypeTIFF,
};
use objc2_foundation::{NSData, NSString, NSURL};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const MAX_IMAGE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone)]
pub struct ClipboardState {
    pub paused: Arc<AtomicBool>,
    pub db_path: PathBuf,
    pub data_dir: PathBuf,
}

pub fn clipboard_image_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("clipboard")
}

fn frontmost_app_name() -> String {
    autoreleasepool(|_| {
        NSWorkspace::sharedWorkspace()
            .frontmostApplication()
            .and_then(|app: objc2::rc::Retained<NSRunningApplication>| app.localizedName())
            .map(|name| name.to_string())
            .unwrap_or_else(|| "未知来源".to_string())
    })
}

#[allow(static_mut_refs)]
fn pasteboard_type_string() -> &'static NSString {
    unsafe { NSPasteboardTypeString }
}

#[allow(static_mut_refs)]
fn pasteboard_type_png() -> &'static NSString {
    unsafe { NSPasteboardTypePNG }
}

#[allow(static_mut_refs)]
fn pasteboard_type_file_url() -> &'static NSString {
    unsafe { NSPasteboardTypeFileURL }
}

#[allow(static_mut_refs)]
fn pasteboard_type_tiff() -> &'static NSString {
    unsafe { NSPasteboardTypeTIFF }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// macOS 截图与多数图片复制使用 TIFF；转换为 PNG 以便预览与去重。
fn convert_tiff_to_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let image = image::load_from_memory(bytes).ok()?;
    let mut png = Vec::new();
    image
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .ok()?;
    Some(png)
}

fn captured_image_item(bytes: Vec<u8>, data_dir: &Path, id: &str, source: &str, time: &str, created: &str, note: Option<&str>) -> Option<(ClipboardItemDto, PathBuf)> {
    if bytes.len() > MAX_IMAGE_BYTES || bytes.is_empty() {
        return None;
    }
    let dir = clipboard_image_dir(data_dir);
    fs::create_dir_all(&dir).ok()?;
    let image_path = dir.join(format!("{id}.png"));
    fs::write(&image_path, &bytes).ok()?;
    let meta = match note {
        Some(note) => format!("PNG · {} KB · {note}", (bytes.len() / 1024).max(1)),
        None => format!("PNG · {} KB", (bytes.len() / 1024).max(1)),
    };
    Some((
        ClipboardItemDto {
            id: id.to_string(),
            kind: "image".to_string(),
            content: "图片".to_string(),
            source: source.to_string(),
            time: time.to_string(),
            pinned: false,
            meta: Some(meta),
            path: None,
            image_path: Some(image_path.to_string_lossy().into_owned()),
            dedup_key: format!("image:{}", sha256_hex(&bytes)),
            created: created.to_string(),
        },
        image_path,
    ))
}

fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| path.to_string())
}

/// 在主线程读取一次系统剪切板。返回 (changeCount, 可选新记录)。
fn read_pasteboard(
    paused: bool,
    last_count: i64,
    data_dir: &Path,
) -> (i64, Option<ClipboardItemDto>, Option<String>) {
    autoreleasepool(|_| {
        let pasteboard = NSPasteboard::generalPasteboard();
        let count = pasteboard.changeCount() as i64;
        if paused || count == last_count {
            return (count, None, None);
        }

        let source = frontmost_app_name();
        let created = db::clipboard_created();
        let time = db::clipboard_time();
        let id = Uuid::new_v4().to_string();

        // 1) 文件链接优先：Finder 复制文件时常同时带有文件名字符串。
        if let Some(raw) = pasteboard.stringForType(pasteboard_type_file_url()) {
            let raw = raw.to_string();
            if let Some(url) = NSURL::URLWithString(&NSString::from_str(&raw)) {
                if let Some(path) = url.path() {
                    let path = path.to_string();
                    if !path.is_empty() {
                        return (
                            count,
                            Some(ClipboardItemDto {
                                id,
                                kind: "file".to_string(),
                                content: file_name(&path),
                                source,
                                time,
                                pinned: false,
                                meta: Some("文件链接".to_string()),
                                path: Some(path.clone()),
                                image_path: None,
                                dedup_key: format!("file:{path}"),
                                created,
                            }),
                            None,
                        );
                    }
                }
            }
        }

        // 2) 图片：PNG 原样保存；TIFF（截图/多数图片复制）转换后保存，均限 2 MiB。
        if let Some(data) = pasteboard.dataForType(pasteboard_type_png()) {
            let bytes = data.to_vec();
            if bytes.len() > MAX_IMAGE_BYTES {
                return (count, None, Some("已忽略超过 2 MiB 的图片".to_string()));
            }
            if !bytes.is_empty() {
                if let Some((item, _)) = captured_image_item(bytes, data_dir, &id, &source, &time, &created, None) {
                    return (count, Some(item), None);
                }
            }
        }
        if let Some(data) = pasteboard.dataForType(pasteboard_type_tiff()) {
            let tiff = data.to_vec();
            // TIFF 未经压缩，先转换再按 PNG 实际大小应用上限；超大的原始数据直接跳过。
            if tiff.len() > 32 * 1024 * 1024 {
                return (count, None, Some("已忽略超过 32 MiB 的原始图片数据".to_string()));
            }
            if !tiff.is_empty() {
                if let Some(png) = convert_tiff_to_png(&tiff) {
                    if let Some((item, _)) = captured_image_item(png, data_dir, &id, &source, &time, &created, Some("由 TIFF 转换")) {
                        return (count, Some(item), None);
                    }
                }
                return (count, None, Some("图片转换后超过 2 MiB，未记录".to_string()));
            }
        }

        // 3) 纯文本。
        if let Some(value) = pasteboard.stringForType(pasteboard_type_string()) {
            let text = value.to_string();
            if !text.trim().is_empty() {
                return (
                    count,
                    Some(ClipboardItemDto {
                        id,
                        kind: "text".to_string(),
                        content: text.clone(),
                        source,
                        time,
                        pinned: false,
                        meta: Some(format!("{} 个字符", text.chars().count())),
                        path: None,
                        image_path: None,
                        dedup_key: format!("text:{text}"),
                        created,
                    }),
                    None,
                );
            }
        }

        (count, None, None)
    })
}

fn remove_files(paths: &[String]) {
    for path in paths {
        let _ = fs::remove_file(path);
    }
}

pub fn start_watcher(app: AppHandle, state: ClipboardState) {
    thread::spawn(move || {
        let (tx, rx) = mpsc::channel::<(i64, Option<ClipboardItemDto>, Option<String>)>();
        let mut last_count: i64 = -1;
        loop {
            let paused = state.paused.load(Ordering::Relaxed);
            let tx = tx.clone();
            let data_dir = state.data_dir.clone();
            let last = last_count;
            let dispatched = app.run_on_main_thread(move || {
                let result = read_pasteboard(paused, last, &data_dir);
                let _ = tx.send(result);
            });
            if dispatched.is_err() {
                break;
            }
            if let Ok((count, item, skipped)) = rx.recv_timeout(Duration::from_secs(3)) {
                last_count = count;
                if let Some(message) = skipped {
                    let _ = app.emit("clipboard-skipped", message);
                }
                if let Some(item) = item {
                    // 每条记录都新开连接，必须设置 busy_timeout，避免与主连接、扫描连接并发写时报 SQLITE_BUSY。
                    let saved = Connection::open(&state.db_path)
                        .map_err(|error| format!("打开剪切板数据库失败：{error}"))
                        .and_then(|conn| {
                            let _ = conn.busy_timeout(Duration::from_millis(5000));
                            db::upsert_clipboard_item(&conn, &item).map(|removed| (conn, removed))
                        });
                    match saved {
                        Ok((conn, removed)) => {
                            remove_files(&removed);
                            if let Err(error) = db::list_clipboard_items(&conn)
                                .and_then(|items| app.emit("clipboard-updated", items).map_err(|error| format!("广播剪切板更新失败：{error}")))
                            {
                                eprintln!("[clipboard] {error}");
                            }
                        }
                        Err(error) => {
                            // 保存失败必须让用户知道，否则该条剪贴板内容会被静默丢弃。
                            eprintln!("[clipboard] {error}");
                            let _ = app.emit("clipboard-save-failed", error);
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(600));
        }
    });
}

/// 把一条历史记录写回系统剪切板。
pub fn write_back(app: &AppHandle, item: &ClipboardItemDto) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<bool>();
    let kind = item.kind.clone();
    let content = item.content.clone();
    let path = item.path.clone().unwrap_or_default();
    let image_path = item.image_path.clone().unwrap_or_default();
    app.run_on_main_thread(move || {
        let ok = autoreleasepool(|_| {
            let pasteboard = NSPasteboard::generalPasteboard();
            pasteboard.clearContents();
            match kind.as_str() {
                "text" => pasteboard.setString_forType(
                    &NSString::from_str(&content),
                    pasteboard_type_string(),
                ),
                "file" => {
                    let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
                    match url.absoluteString() {
                        Some(value) => pasteboard.setString_forType(&value, pasteboard_type_file_url()),
                        None => false,
                    }
                }
                "image" => match fs::read(&image_path) {
                    Ok(bytes) => pasteboard.setData_forType(
                        Some(&NSData::with_bytes(&bytes)),
                        pasteboard_type_png(),
                    ),
                    Err(_) => false,
                },
                _ => false,
            }
        });
        let _ = tx.send(ok);
    })
    .map_err(|error| format!("无法在主线程写入剪切板：{error}"))?;
    match rx.recv_timeout(Duration::from_secs(3)) {
        Ok(true) => Ok(()),
        _ => Err("写入系统剪切板失败。".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiff_from_screenshot_style_copy_converts_to_previewable_png() {
        let rgb = image::DynamicImage::new_rgb8(48, 32).into_rgb8();
        let mut tiff = Vec::new();
        image::DynamicImage::ImageRgb8(rgb)
            .write_to(&mut std::io::Cursor::new(&mut tiff), image::ImageFormat::Tiff)
            .unwrap();
        let png = convert_tiff_to_png(&tiff).expect("TIFF 应可转换");
        let decoded = image::load_from_memory(&png).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (48, 32));
        assert_ne!(png, tiff);
    }

    #[test]
    fn corrupt_image_bytes_are_rejected_without_panicking() {
        assert!(convert_tiff_to_png(b"not an image").is_none());
        assert!(convert_tiff_to_png(&[]).is_none());
    }

    #[test]
    fn captured_image_rejects_empty_and_oversized_data() {
        let temp = tempfile::tempdir().unwrap();
        let created = db::clipboard_created();
        let time = db::clipboard_time();
        assert!(captured_image_item(Vec::new(), temp.path(), "id", "Finder", &time, &created, None).is_none());
        assert!(captured_image_item(vec![0u8; MAX_IMAGE_BYTES + 1], temp.path(), "id", "Finder", &time, &created, None).is_none());
    }
}
