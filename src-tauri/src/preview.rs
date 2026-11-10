use crate::models::ClipboardItemDto;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_PREVIEW_BYTES: u64 = 16 * 1024 * 1024;

pub fn image_path(item: &ClipboardItemDto, data_dir: &Path) -> Result<PathBuf, String> {
    let path = match item.kind.as_str() {
        "image" => {
            let path = item.image_path.as_deref().ok_or("图片缓存已不存在")?;
            let resolved = Path::new(path).canonicalize().map_err(|_| "图片缓存已不存在")?;
            let cache = data_dir.join("clipboard").canonicalize().map_err(|_| "图片缓存已不存在")?;
            if !resolved.starts_with(cache) { return Err("图片不在剪切板缓存目录中".to_string()); }
            resolved
        }
        "file" => {
            let path = item.path.as_deref().ok_or("文件链接无效")?;
            Path::new(path).canonicalize().map_err(|_| "原图片文件已被移动、删除或无法访问")?
        }
        _ => return Err("这条记录不是图片或图片文件链接".to_string()),
    };
    let extension = path.extension().and_then(|value| value.to_str()).unwrap_or_default().to_ascii_lowercase();
    if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "jpe" | "jfif" | "gif" | "webp" | "bmp" | "ico" | "svg" | "avif" | "heic" | "heif" | "tif" | "tiff") {
        return Err("这条文件记录不是支持预览的图片格式".to_string());
    }
    if !path.is_file() { return Err("图片路径不是文件".to_string()); }
    Ok(path)
}

pub fn image_bytes(item: &ClipboardItemDto, data_dir: &Path) -> Result<Vec<u8>, String> {
    let path = image_path(item, data_dir)?;
    let file = File::open(path).map_err(|error| format!("无法读取图片：{error}"))?;
    if file.metadata().map_err(|error| error.to_string())?.len() > MAX_PREVIEW_BYTES {
        return Err("图片超过 16 MiB，请使用系统预览打开".to_string());
    }
    let mut bytes = Vec::new();
    file.take(MAX_PREVIEW_BYTES + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_PREVIEW_BYTES { return Err("图片超过 16 MiB，请使用系统预览打开".to_string()); }
    if bytes.is_empty() { return Err("图片文件为空".to_string()); }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn file_item(path: &Path) -> ClipboardItemDto {
        ClipboardItemDto { id: "preview".into(), kind: "file".into(), content: "图片".into(), source: "Finder".into(), time: "12:00".into(), pinned: false, meta: None, path: Some(path.to_string_lossy().into()), image_path: None, dedup_key: "file-preview".into(), created: "now".into() }
    }
    #[test]
    fn reads_file_links_without_copying_or_modifying_original() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("photo.PNG");
        std::fs::write(&file, b"image content").unwrap();
        assert_eq!(image_bytes(&file_item(&file), temp.path()).unwrap(), b"image content");
        assert_eq!(std::fs::read(file).unwrap(), b"image content");
        assert_eq!(std::fs::read_dir(temp.path()).unwrap().count(), 1);
    }
    #[test]
    fn rejects_missing_nonimage_empty_and_oversized_files() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("photo.png");
        assert!(image_bytes(&file_item(&path), temp.path()).is_err());
        File::create(&path).unwrap();
        assert!(image_bytes(&file_item(&path), temp.path()).unwrap_err().contains("为空"));
        File::create(&path).unwrap().set_len(MAX_PREVIEW_BYTES + 1).unwrap();
        assert!(image_bytes(&file_item(&path), temp.path()).unwrap_err().contains("16 MiB"));
        let text = temp.path().join("notes.txt");
        std::fs::write(&text, "hello").unwrap();
        assert!(image_bytes(&file_item(&text), temp.path()).is_err());
    }
    #[test]
    fn cached_images_are_limited_to_application_clipboard_cache() {
        let temp = tempfile::tempdir().unwrap();
        let cache = temp.path().join("clipboard");
        std::fs::create_dir(&cache).unwrap();
        let path = cache.join("image.png");
        std::fs::write(&path, b"cached").unwrap();
        let mut item = file_item(&path);
        item.kind = "image".into();
        item.image_path = item.path.take();
        assert_eq!(image_bytes(&item, temp.path()).unwrap(), b"cached");
        let outside = temp.path().join("outside.png");
        std::fs::write(&outside, b"not cache").unwrap();
        item.image_path = Some(outside.to_string_lossy().into());
        assert!(image_bytes(&item, temp.path()).is_err());
    }
}
