use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const MAX_INPUT_BYTES: u64 = 25 * 1024 * 1024;

pub fn read_merge_image(path: &Path) -> Result<Vec<u8>, String> {
    if !path.is_absolute() {
        return Err("图片路径必须为绝对路径".to_string());
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "avif") {
        return Err("图片格式不受支持".to_string());
    }
    let metadata = path
        .metadata()
        .map_err(|error| format!("无法读取图片信息：{error}"))?;
    if !metadata.is_file() {
        return Err("请选择图片文件".to_string());
    }
    if metadata.len() > MAX_INPUT_BYTES {
        return Err("图片超过 25 MiB".to_string());
    }
    let file = std::fs::File::open(path).map_err(|error| format!("无法打开图片：{error}"))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_INPUT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("无法读取图片：{error}"))?;
    if bytes.len() as u64 > MAX_INPUT_BYTES {
        return Err("图片超过 25 MiB".to_string());
    }
    Ok(bytes)
}

pub fn validate_save_path(raw: &str) -> Result<PathBuf, String> {
    if raw.trim().is_empty() {
        return Err("保存路径不能为空".to_string());
    }
    let target = PathBuf::from(raw);
    if !target.is_absolute() {
        return Err("保存路径必须为绝对路径".to_string());
    }
    let Some(parent) = target.parent() else {
        return Err("无效的保存路径".to_string());
    };
    if !parent.is_dir() {
        return Err("目标目录不存在".to_string());
    }
    Ok(target)
}

pub fn write_merged_image(path: &str, bytes: &[u8]) -> Result<String, String> {
    let target = validate_save_path(path)?;
    if !target
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
    {
        return Err("请选择以 .png 结尾的保存路径".to_string());
    }
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("导出的数据不是 PNG 图片".to_string());
    }

    let temporary = target.with_file_name(format!(".dockyard-export-{}.tmp", uuid::Uuid::new_v4()));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|error| format!("创建导出临时文件失败：{error}"))?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if let Err(error) = written.and_then(|()| std::fs::rename(&temporary, &target)) {
        let _ = std::fs::remove_file(&temporary);
        return Err(format!("保存图片失败：{error}"));
    }
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_replaces_merged_png_after_validating_data() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("merged.PNG");
        let path_str = path.to_str().unwrap();
        let encode_pixel = |color| {
            let mut bytes = std::io::Cursor::new(Vec::new());
            image::RgbImage::from_pixel(1, 1, image::Rgb(color))
                .write_to(&mut bytes, image::ImageFormat::Png)
                .unwrap();
            bytes.into_inner()
        };
        let original = encode_pixel([100, 150, 200]);
        let replacement = encode_pixel([10, 20, 30]);

        assert_eq!(write_merged_image(path_str, &original).unwrap(), path_str);
        assert_eq!(std::fs::read(&path).unwrap(), original);
        assert_eq!(write_merged_image(path_str, &replacement).unwrap(), path_str);
        assert!(write_merged_image(path_str, b"%PDF-").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), replacement);
        let wrong_extension = temp.path().join("merged.pdf");
        assert!(write_merged_image(wrong_extension.to_str().unwrap(), &original).is_err());
    }

    #[test]
    fn cleans_up_temporary_png_when_replacement_fails() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().join("merged.png");
        std::fs::create_dir(&directory).unwrap();
        let png = b"\x89PNG\r\n\x1a\n";

        assert!(write_merged_image(directory.to_str().unwrap(), png).is_err());
        assert!(directory.is_dir());
        assert_eq!(std::fs::read_dir(temp.path()).unwrap().count(), 1);
    }

    #[test]
    fn reads_supported_image_bytes_and_rejects_oversized_or_non_file_inputs() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("测试.PNG");
        let bytes = b"\x89PNG\r\n\x1a\n";
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(read_merge_image(&path).unwrap(), bytes);

        let oversized = temp.path().join("oversized.png");
        std::fs::File::create(&oversized)
            .unwrap()
            .set_len(MAX_INPUT_BYTES + 1)
            .unwrap();
        assert!(read_merge_image(&oversized).unwrap_err().contains("25 MiB"));

        let directory = temp.path().join("directory.png");
        std::fs::create_dir(&directory).unwrap();
        assert!(read_merge_image(&directory).is_err());
        assert!(read_merge_image(Path::new("relative.png")).is_err());
        assert!(read_merge_image(&path.with_extension("pdf")).is_err());
    }

    #[test]
    fn validates_tool_save_path() {
        let temp = tempfile::tempdir().unwrap();
        let ok = temp.path().join("merged.pdf");
        assert_eq!(validate_save_path(ok.to_str().unwrap()).unwrap(), ok);
        assert!(validate_save_path("").is_err());
        assert!(validate_save_path("relative/merged.pdf").is_err());
        assert!(validate_save_path("/nonexistent-dockyard-dir/merged.pdf").is_err());
    }
}
