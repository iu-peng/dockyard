use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::process::Command;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrinterInfoDto {
    /// CUPS 队列名（传给 `lp -d` 的精确标识符）。
    pub name: String,
    /// 面向用户的展示名称（来自 `printer-info`，缺省回退到 `name`）。
    pub display_name: String,
    pub is_default: bool,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrinterCapabilitiesDto {
    pub printer: String,
    pub media_sizes: Vec<String>,
    pub default_media: String,
    pub supports_color: bool,
    pub supports_duplex: bool,
    pub default_duplex: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintPdfOptions {
    pub printer: Option<String>,
    pub copies: u32,
    pub page_range: Option<String>,
    pub sides: String,
    pub color_mode: String,
    pub media: String,
    pub fit_to_page: bool,
    pub orientation: String,
}

fn parse_default_printer(stdout: &str) -> Option<String> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((_, rhs)) = trimmed.rsplit_once(':').or_else(|| trimmed.rsplit_once('：')) {
            let name = rhs.trim();
            if !name.is_empty() && !name.contains(' ') {
                return Some(name.to_string());
            }
        }
    }
    None
}

/// 解析 `lpstat -p` 输出（同时兼容英文与 macOS 简体中文输出），返回 `queue_name -> status`。
fn parse_lpstat_p_statuses(stdout: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("printer ") {
            let mut parts = rest.split_whitespace();
            let Some(name) = parts.next() else { continue };
            if name.is_empty() {
                continue;
            }
            let lower = rest.to_ascii_lowercase();
            let status = if lower.contains("disabled") {
                "disabled"
            } else if lower.contains("now printing") {
                "printing"
            } else if lower.contains("is idle") {
                "idle"
            } else {
                "unknown"
            };
            map.insert(name.to_string(), status.to_string());
            continue;
        }

        // macOS 简体中文格式示例：
        // "打印机_172_16_254_35已停用，时间始于..."
        // "打印机Office_LaserJet现正空闲。..."
        // "打印机Office_LaserJet正在打印..."
        if let Some(rest) = trimmed.strip_prefix("打印机") {
            let rest = rest.trim_start();
            let markers: &[(&str, &str)] = &[
                ("已停用", "disabled"),
                ("已禁用", "disabled"),
                ("正在打印", "printing"),
                ("现正空闲", "idle"),
                ("空闲", "idle"),
            ];
            for (marker, status) in markers {
                if let Some(idx) = rest.find(marker) {
                    let name = rest[..idx].trim();
                    if !name.is_empty() && !name.contains(' ') {
                        map.insert(name.to_string(), (*status).to_string());
                    }
                    break;
                }
            }
        }
    }
    map
}

/// 解析 `lpoptions -p <name>` 的 `key=value`（支持单引号与双引号包裹的含空格值）。
fn parse_lpoptions_map(stdout: &str) -> HashMap<String, String> {
    let mut result = HashMap::new();
    let bytes = stdout.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    while i < len {
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= len {
            break;
        }
        let key_start = i;
        while i < len && bytes[i] != b'=' && !bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let key = &stdout[key_start..i];
        if i >= len || bytes[i] != b'=' {
            continue;
        }
        i += 1; // skip '='
        let val = if i < len && (bytes[i] == b'\'' || bytes[i] == b'"') {
            let quote = bytes[i];
            i += 1;
            let val_start = i;
            while i < len && bytes[i] != quote {
                i += 1;
            }
            let slice = &stdout[val_start..i];
            if i < len {
                i += 1;
            }
            slice.to_string()
        } else {
            let val_start = i;
            while i < len && !bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            stdout[val_start..i].to_string()
        };
        if !key.is_empty() {
            result.insert(key.to_string(), val);
        }
    }
    result
}

fn status_from_lpoptions(opts: &HashMap<String, String>) -> Option<&'static str> {
    match opts.get("printer-state").map(String::as_str) {
        Some("3") => Some("idle"),
        Some("4") => Some("printing"),
        Some("5") => Some("disabled"),
        _ => None,
    }
}

/// 读取当前 macOS 系统 CUPS 已配置及 Bonjour/AirPrint 可用打印机列表（不依赖系统语言）。
pub fn list_printers() -> Result<Vec<PrinterInfoDto>, String> {
    let default_out = Command::new("/usr/bin/lpstat")
        .arg("-d")
        .output()
        .map_err(|error| format!("无法查询系统默认打印机：{error}"))?;
    let default_name = parse_default_printer(&String::from_utf8_lossy(&default_out.stdout));

    // `lpstat -p` 返回已配置队列的状态（中英文均解析）
    let p_statuses = Command::new("/usr/bin/lpstat")
        .arg("-p")
        .output()
        .ok()
        .map(|out| parse_lpstat_p_statuses(&String::from_utf8_lossy(&out.stdout)))
        .unwrap_or_default();

    // `lpstat -e` 严格输出每行一个队列名，不依赖语言，同时包含已配置和 Bonjour/AirPrint 打印机
    let mut queue_names: BTreeMap<String, ()> = BTreeMap::new();
    if let Ok(enum_out) = Command::new("/usr/bin/lpstat").arg("-e").output() {
        if enum_out.status.success() {
            for line in String::from_utf8_lossy(&enum_out.stdout).lines() {
                let name = line.trim();
                if !name.is_empty() && !name.contains(' ') {
                    queue_names.insert(name.to_string(), ());
                }
            }
        }
    }
    for name in p_statuses.keys() {
        queue_names.insert(name.clone(), ());
    }
    if let Some(def) = &default_name {
        queue_names.insert(def.clone(), ());
    }

    let mut printers = Vec::with_capacity(queue_names.len());
    for name in queue_names.into_keys() {
        let opts = Command::new("/usr/bin/lpoptions")
            .arg("-p")
            .arg(&name)
            .output()
            .ok()
            .filter(|out| out.status.success())
            .map(|out| parse_lpoptions_map(&String::from_utf8_lossy(&out.stdout)))
            .unwrap_or_default();

        let display_name = opts
            .get("printer-info")
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| name.clone());

        let status = status_from_lpoptions(&opts)
            .map(ToString::to_string)
            .or_else(|| p_statuses.get(&name).cloned())
            .unwrap_or_else(|| "idle".to_string());

        printers.push(PrinterInfoDto {
            is_default: default_name.as_deref() == Some(name.as_str()),
            name,
            display_name,
            status,
        });
    }

    printers.sort_by(|a, b| {
        b.is_default
            .cmp(&a.is_default)
            .then_with(|| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()))
    });
    Ok(printers)
}

const KNOWN_MEDIA_ORDER: &[&str] = &["A4", "Letter", "A5", "B5", "Legal", "A6", "Executive"];

fn parse_printer_capabilities(printer: &str, stdout: &str) -> PrinterCapabilitiesDto {
    let mut raw_media = Vec::new();
    let mut default_media: Option<String> = None;
    let mut saw_color_key = false;
    let mut supports_color = false;
    let mut supports_duplex = false;
    let mut default_duplex = "one-sided".to_string();

    for line in stdout.lines() {
        let Some((left, right)) = line.split_once(':') else {
            continue;
        };
        let key = left.split('/').next().unwrap_or("").trim();
        let tokens: Vec<&str> = right.split_whitespace().collect();

        if key.eq_ignore_ascii_case("PageSize") {
            for token in &tokens {
                let is_def = token.starts_with('*');
                let clean = token.trim_start_matches('*');
                if KNOWN_MEDIA_ORDER.contains(&clean) {
                    if !raw_media.iter().any(|m: &String| m == clean) {
                        raw_media.push(clean.to_string());
                    }
                    if is_def {
                        default_media = Some(clean.to_string());
                    }
                }
            }
        } else if key.eq_ignore_ascii_case("ColorModel") {
            saw_color_key = true;
            for token in &tokens {
                let clean = token.trim_start_matches('*').to_ascii_lowercase();
                if clean.contains("rgb") || clean.contains("cmyk") || clean.contains("color") {
                    supports_color = true;
                }
            }
        } else if key.eq_ignore_ascii_case("HPColorAsGray") {
            saw_color_key = true;
            for token in &tokens {
                let clean = token.trim_start_matches('*');
                if clean.eq_ignore_ascii_case("false") {
                    supports_color = true;
                }
            }
        } else if key.eq_ignore_ascii_case("Duplex") {
            for token in &tokens {
                let is_def = token.starts_with('*');
                let clean = token.trim_start_matches('*');
                if clean.eq_ignore_ascii_case("DuplexNoTumble") {
                    supports_duplex = true;
                    if is_def {
                        default_duplex = "two-sided-long-edge".to_string();
                    }
                } else if clean.eq_ignore_ascii_case("DuplexTumble") {
                    supports_duplex = true;
                    if is_def {
                        default_duplex = "two-sided-short-edge".to_string();
                    }
                }
            }
        }
    }

    // 按常用顺序排列真实支持的纸张尺寸；若驱动未声明 PageSize，则回退为 A4
    let mut media_sizes: Vec<String> = KNOWN_MEDIA_ORDER
        .iter()
        .filter(|m| raw_media.iter().any(|r| r == **m))
        .map(|m| (*m).to_string())
        .collect();
    if media_sizes.is_empty() {
        media_sizes.push("A4".to_string());
    }
    let default_media = default_media
        .filter(|m| media_sizes.contains(m))
        .unwrap_or_else(|| {
            if media_sizes.iter().any(|m| m == "A4") {
                "A4".to_string()
            } else {
                media_sizes[0].clone()
            }
        });

    // 若 PPD/IPP 未提供 ColorModel/HPColorAsGray 字段，保守默认为不支持彩色或以实际队列为准；
    // 实际上 macOS CUPS 对彩色打印机都会暴露 ColorModel=RGB/Color，此处仅当明确声明支持彩色时开启。
    let _ = saw_color_key;

    PrinterCapabilitiesDto {
        printer: printer.to_string(),
        media_sizes,
        default_media,
        supports_color,
        supports_duplex,
        default_duplex,
    }
}

/// 查询指定打印机在 macOS CUPS 中的真实硬件能力（纸张尺寸、彩色、自动双面）。
pub fn get_printer_capabilities(printer: &str) -> Result<PrinterCapabilitiesDto, String> {
    let trimmed = printer.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return Err("打印机名称无效".to_string());
    }
    let output = Command::new("/usr/bin/lpoptions")
        .arg("-p")
        .arg(trimmed)
        .arg("-l")
        .output()
        .map_err(|error| format!("无法读取打印机能力：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("无法读取打印机「{trimmed}」的配置能力")
        } else {
            format!("读取打印机配置能力失败：{stderr}")
        });
    }
    Ok(parse_printer_capabilities(
        trimmed,
        &String::from_utf8_lossy(&output.stdout),
    ))
}

fn validate_page_range(raw: &str) -> Result<Option<String>, String> {
    let compact: String = raw.chars().filter(|ch| !ch.is_ascii_whitespace()).collect();
    if compact.is_empty() {
        return Ok(None);
    }
    for segment in compact.split(',') {
        if segment.is_empty() {
            return Err("页码范围格式无效，请使用如 1-3, 5 的格式".to_string());
        }
        if let Some((start_s, end_s)) = segment.split_once('-') {
            let start: u32 = start_s
                .parse()
                .map_err(|_| "页码范围包含无效数字".to_string())?;
            let end: u32 = end_s
                .parse()
                .map_err(|_| "页码范围包含无效数字".to_string())?;
            if start == 0 || end == 0 || start > end {
                return Err("页码范围起始页不能大于结束页，且必须从 1 开始".to_string());
            }
        } else {
            let page: u32 = segment
                .parse()
                .map_err(|_| "页码范围包含无效数字".to_string())?;
            if page == 0 {
                return Err("页码必须从 1 开始".to_string());
            }
        }
    }
    Ok(Some(compact))
}

fn build_lp_args(options: &PrintPdfOptions, pdf_path: &str) -> Result<Vec<String>, String> {
    if options.copies == 0 || options.copies > 99 {
        return Err("打印份数需在 1 到 99 之间".to_string());
    }
    let mut args = Vec::new();
    if let Some(printer) = options.printer.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if printer.starts_with('-') {
            return Err("打印机名称无效".to_string());
        }
        args.push("-d".to_string());
        args.push(printer.to_string());
    }
    args.push("-n".to_string());
    args.push(options.copies.to_string());

    if let Some(raw_range) = options.page_range.as_deref() {
        if let Some(valid_range) = validate_page_range(raw_range)? {
            args.push("-P".to_string());
            args.push(valid_range);
        }
    }

    let sides = match options.sides.as_str() {
        "one-sided" => "one-sided",
        "two-sided-long-edge" => "two-sided-long-edge",
        "two-sided-short-edge" => "two-sided-short-edge",
        _ => return Err("不支持的双面打印选项".to_string()),
    };
    args.push("-o".to_string());
    args.push(format!("sides={sides}"));

    if options.color_mode == "grayscale" {
        args.push("-o".to_string());
        args.push("ColorModel=Gray".to_string());
    }

    let media = match options.media.as_str() {
        "A4" => "A4",
        "Letter" => "Letter",
        "A5" => "A5",
        "B5" => "B5",
        "Legal" => "Legal",
        "A6" => "A6",
        "Executive" => "Executive",
        _ => return Err("不支持的纸张尺寸".to_string()),
    };
    args.push("-o".to_string());
    args.push(format!("media={media}"));

    if options.fit_to_page {
        args.push("-o".to_string());
        args.push("fit-to-page".to_string());
    }

    match options.orientation.as_str() {
        "portrait" => {
            args.push("-o".to_string());
            args.push("orientation-requested=3".to_string());
        }
        "landscape" => {
            args.push("-o".to_string());
            args.push("orientation-requested=4".to_string());
        }
        "auto" => {}
        _ => return Err("不支持的打印方向选项".to_string()),
    }

    args.push("--".to_string());
    args.push(pdf_path.to_string());
    Ok(args)
}

/// 将合并生成的 PDF 写入系统临时目录并提交给 macOS CUPS 打印队列，提交后立即清理临时文件。
pub fn print_pdf_bytes(bytes: &[u8], options: PrintPdfOptions) -> Result<String, String> {
    if !bytes.starts_with(b"%PDF-") {
        return Err("待打印的数据不是有效的 PDF 文档".to_string());
    }
    let temp_path = std::env::temp_dir().join(format!("dockyard-print-{}.pdf", uuid::Uuid::new_v4()));
    let path_str = temp_path.to_string_lossy().to_string();
    let args = build_lp_args(&options, &path_str)?;

    std::fs::write(&temp_path, bytes).map_err(|error| format!("无法准备打印临时文件：{error}"))?;
    let output = Command::new("/usr/bin/lp")
        .args(&args)
        .output();
    let _ = std::fs::remove_file(&temp_path);

    let output = output.map_err(|error| format!("无法调用系统打印服务：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "提交打印任务失败，请确认已连接打印机".to_string()
        } else {
            format!("提交打印任务失败：{stderr}")
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(if stdout.is_empty() {
        "已提交到系统打印队列".to_string()
    } else {
        stdout
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lpstat_en_and_zh_and_lpoptions() {
        assert_eq!(
            parse_default_printer("system default destination: Office_LaserJet\n").as_deref(),
            Some("Office_LaserJet")
        );
        assert_eq!(
            parse_default_printer("系统默认目的位置：_172_16_254_35\n").as_deref(),
            Some("_172_16_254_35")
        );

        let en = parse_lpstat_p_statuses(
            "printer HP_Color is idle.  enabled since Tue\n\
             printer Office_LaserJet now printing Office_LaserJet-12.\n\
             printer Old_Printer disabled since Mon -\n",
        );
        assert_eq!(en.get("HP_Color").map(String::as_str), Some("idle"));
        assert_eq!(en.get("Office_LaserJet").map(String::as_str), Some("printing"));
        assert_eq!(en.get("Old_Printer").map(String::as_str), Some("disabled"));

        let zh = parse_lpstat_p_statuses(
            "打印机_172_16_254_35已停用，时间始于三 12/ 2 10:49:45 2026 -\n\tPaused\n\
             打印机Office_Jet现正空闲。\n",
        );
        assert_eq!(zh.get("_172_16_254_35").map(String::as_str), Some("disabled"));
        assert_eq!(zh.get("Office_Jet").map(String::as_str), Some("idle"));

        let opts = parse_lpoptions_map(
            "copies=1 printer-info='HP Laser MFP 323sdnw (18:BC:8B)' printer-location printer-state=5",
        );
        assert_eq!(
            opts.get("printer-info").map(String::as_str),
            Some("HP Laser MFP 323sdnw (18:BC:8B)")
        );
        assert_eq!(status_from_lpoptions(&opts), Some("disabled"));

        let mono_caps = parse_printer_capabilities(
            "_172_16_254_35",
            "PageSize/Media Size: Letter Legal *A4 A5 B5\n\
             HPColorAsGray/Print Color as Gray: *True\n",
        );
        assert_eq!(mono_caps.default_media, "A4");
        assert_eq!(mono_caps.media_sizes, vec!["A4", "Letter", "A5", "B5", "Legal"]);
        assert!(!mono_caps.supports_color);
        assert!(!mono_caps.supports_duplex);

        let duplex_caps = parse_printer_capabilities(
            "HP_Laser_MFP_323sdnw_18_BC_8B_",
            "PageSize/Media Size: *A4 A5 Letter\n\
             ColorModel/Output Mode: *Gray RGB\n\
             Duplex/Duplex: *None DuplexNoTumble DuplexTumble\n",
        );
        assert!(duplex_caps.supports_color);
        assert!(duplex_caps.supports_duplex);
        assert_eq!(duplex_caps.default_duplex, "one-sided");
    }

    #[test]
    fn validates_page_ranges_and_builds_lp_args() {
        assert_eq!(validate_page_range(" 1 - 3 , 5 ").unwrap().as_deref(), Some("1-3,5"));
        assert_eq!(validate_page_range("   ").unwrap(), None);
        assert!(validate_page_range("0-2").is_err());
        assert!(validate_page_range("4-2").is_err());
        assert!(validate_page_range("1,a").is_err());

        let args = build_lp_args(
            &PrintPdfOptions {
                printer: Some("_172_16_254_35".into()),
                copies: 2,
                page_range: Some("1-2, 4".into()),
                sides: "two-sided-long-edge".into(),
                color_mode: "grayscale".into(),
                media: "A4".into(),
                fit_to_page: true,
                orientation: "landscape".into(),
            },
            "/tmp/test.pdf",
        )
        .unwrap();
        assert!(args.contains(&"-d".to_string()));
        assert!(args.contains(&"_172_16_254_35".to_string()));
        assert!(args.contains(&"1-2,4".to_string()));
        assert!(args.contains(&"ColorModel=Gray".to_string()));
        assert!(args.contains(&"fit-to-page".to_string()));
        assert!(args.contains(&"orientation-requested=4".to_string()));
    }
}
