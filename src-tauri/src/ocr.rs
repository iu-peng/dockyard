#[cfg(target_os = "macos")]
use objc2::rc::{autoreleasepool, Retained};
#[cfg(target_os = "macos")]
use objc2::runtime::{AnyClass, AnyObject};
#[cfg(target_os = "macos")]
use objc2::msg_send;
#[cfg(target_os = "macos")]
use objc2_foundation::{NSArray, NSData, NSRect, NSString};

const MAX_OCR_IMAGE_BYTES: usize = 20 * 1024 * 1024;

#[cfg(target_os = "macos")]
#[link(name = "Vision", kind = "framework")]
extern "C" {}

#[cfg(target_os = "macos")]
struct OcrFragment {
    y_center: f64,
    x_left: f64,
    text: String,
}

/// 将 Vision 返回的识别块按视觉行（从上到下、同行从左到右）拼接，便于发票同行键值匹配。
#[cfg(target_os = "macos")]
fn assemble_lines(mut fragments: Vec<OcrFragment>) -> String {
    if fragments.is_empty() {
        return String::new();
    }
    fragments.sort_by(|a, b| {
        b.y_center
            .total_cmp(&a.y_center)
            .then_with(|| a.x_left.total_cmp(&b.x_left))
    });

    let mut rows: Vec<(f64, Vec<OcrFragment>)> = Vec::new();
    for frag in fragments {
        if let Some((row_y, items)) = rows.last_mut() {
            if (*row_y - frag.y_center).abs() < 0.018 {
                items.push(frag);
                continue;
            }
        }
        rows.push((frag.y_center, vec![frag]));
    }

    let mut lines = Vec::with_capacity(rows.len());
    for (_, mut items) in rows {
        items.sort_by(|a, b| a.x_left.total_cmp(&b.x_left));
        let line = items
            .into_iter()
            .map(|item| item.text)
            .collect::<Vec<_>>()
            .join(" ");
        if !line.trim().is_empty() {
            lines.push(line);
        }
    }
    lines.join("\n")
}

/// 调用 macOS 系统内置 Apple Vision 框架离线识别图片中的中英文与数字文本。
#[cfg(target_os = "macos")]
pub fn recognize_image_text(bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("图片数据为空".to_string());
    }
    if bytes.len() > MAX_OCR_IMAGE_BYTES {
        return Err("图片超过 20 MiB，跳过本地 OCR 识别".to_string());
    }

    autoreleasepool(|_| {
        let req_cls = AnyClass::get(c"VNRecognizeTextRequest")
            .ok_or_else(|| "无法加载 macOS Vision 文字识别组件".to_string())?;
        let handler_cls = AnyClass::get(c"VNImageRequestHandler")
            .ok_or_else(|| "无法加载 macOS Vision 图像处理器".to_string())?;
        let dict_cls = AnyClass::get(c"NSDictionary")
            .ok_or_else(|| "无法创建 Vision 参数字典".to_string())?;

        let req: Retained<AnyObject> = unsafe { msg_send![req_cls, new] };
        // VNRequestTextRecognitionLevelAccurate = 0
        let _: () = unsafe { msg_send![&*req, setRecognitionLevel: 0isize] };
        let _: () = unsafe { msg_send![&*req, setUsesLanguageCorrection: true] };

        let langs = NSArray::from_retained_slice(&[
            NSString::from_str("zh-Hans"),
            NSString::from_str("en-US"),
        ]);
        let _: () = unsafe { msg_send![&*req, setRecognitionLanguages: &*langs] };

        let ns_data = NSData::with_bytes(bytes);
        let empty_dict: Retained<AnyObject> = unsafe { msg_send![dict_cls, dictionary] };
        let alloc_ptr: *mut AnyObject = unsafe { msg_send![handler_cls, alloc] };
        let handler_ptr: *mut AnyObject = unsafe {
            msg_send![alloc_ptr, initWithData: &*ns_data, options: &*empty_dict]
        };
        let handler = unsafe { Retained::from_raw(handler_ptr) }
            .ok_or_else(|| "无法初始化 Vision 图像处理器".to_string())?;

        let requests = NSArray::from_retained_slice(&[req.clone()]);
        let mut err: *mut AnyObject = std::ptr::null_mut();
        let ok: bool =
            unsafe { msg_send![&*handler, performRequests: &*requests, error: &mut err] };
        if !ok {
            let reason = if !err.is_null() {
                let desc: Option<Retained<NSString>> =
                    unsafe { msg_send![err, localizedDescription] };
                desc.map(|s| s.to_string())
                    .unwrap_or_else(|| "未知错误".to_string())
            } else {
                "未知错误".to_string()
            };
            return Err(format!("本地 OCR 识别失败：{reason}"));
        }

        let results: Option<Retained<NSArray<AnyObject>>> = unsafe { msg_send![&*req, results] };
        let Some(results) = results else {
            return Ok(String::new());
        };

        let mut fragments = Vec::with_capacity(results.len());
        for i in 0..results.len() {
            let obs = results.objectAtIndex(i);
            let bbox: NSRect = unsafe { msg_send![&*obs, boundingBox] };
            let candidates: Option<Retained<NSArray<AnyObject>>> =
                unsafe { msg_send![&*obs, topCandidates: 1usize] };
            let Some(candidates) = candidates else {
                continue;
            };
            if candidates.is_empty() {
                continue;
            }
            let top = candidates.objectAtIndex(0);
            let text: Option<Retained<NSString>> = unsafe { msg_send![&*top, string] };
            if let Some(text) = text {
                let content = text.to_string();
                if !content.trim().is_empty() {
                    fragments.push(OcrFragment {
                        y_center: bbox.origin.y + bbox.size.height / 2.0,
                        x_left: bbox.origin.x,
                        text: content,
                    });
                }
            }
        }

        Ok(assemble_lines(fragments))
    })
}

#[cfg(not(target_os = "macos"))]
pub fn recognize_image_text(_bytes: &[u8]) -> Result<String, String> {
    Err("仅 macOS 桌面端支持本地 OCR 文字识别".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_and_handles_valid_png() {
        assert!(recognize_image_text(&[]).is_err());

        // 构造一张 64x64 白色 PNG 验证 Vision 调用链路可正常执行且不崩溃
        let img = image::RgbImage::from_pixel(64, 64, image::Rgb([255, 255, 255]));
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let text = recognize_image_text(&png).unwrap();
        assert!(text.trim().is_empty());
    }
}
