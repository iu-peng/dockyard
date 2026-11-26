use chrono::Utc;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const DEFAULT_MAGPIE_ENDPOINT: &str = "http://127.0.0.1:3425";
pub const MAGPIE_ENDPOINT_SETTING: &str = "magpie_endpoint";
const HTTP_TIMEOUT: Duration = Duration::from_secs(5);
const CLI_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_OUTPUT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MagpieConfigDto {
    pub endpoint: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindowDto {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub used: f64,
    #[serde(default)]
    pub remaining: Option<f64>,
    #[serde(default)]
    pub limit: Option<f64>,
    #[serde(default)]
    pub amount: Option<f64>,
    #[serde(default)]
    pub unit: Option<String>,
    #[serde(default)]
    pub span: Option<f64>,
    #[serde(default, alias = "resets_at")]
    pub resets_at: Option<String>,
    #[serde(default, alias = "runs_out_at")]
    pub runs_out_at: Option<String>,
    #[serde(default)]
    pub text: bool,
    #[serde(default)]
    pub display: Option<String>,
    #[serde(default)]
    pub unlimited: bool,
    #[serde(default)]
    pub aside: bool,
    #[serde(default, alias = "bar_used")]
    pub bar_used: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaEntryDto {
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub plan: Option<String>,
    #[serde(default)]
    pub balance: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default, alias = "read_at")]
    pub read_at: Option<String>,
    #[serde(default)]
    pub windows: Vec<QuotaWindowDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSnapshotDto {
    pub source: String,
    pub endpoint: String,
    pub fetched_at: String,
    pub entries: Vec<QuotaEntryDto>,
}

/// 校验并规范化 Magpie 本地网关地址，只允许本机回环地址，防止向外部主机发请求。
pub fn normalize_endpoint(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok(DEFAULT_MAGPIE_ENDPOINT.to_string());
    }
    let parsed = Url::parse(trimmed)
        .map_err(|_| "Magpie 网关地址格式无效，请使用如 http://127.0.0.1:3425 的本地地址。".to_string())?;
    if parsed.scheme() != "http" {
        return Err("Magpie 本地网关仅支持 http:// 回环地址。".to_string());
    }
    let host = parsed.host_str().unwrap_or_default();
    let is_loopback = matches!(host, "127.0.0.1" | "localhost" | "[::1]" | "::1");
    if !is_loopback {
        return Err("出于安全边界限制，Magpie 网关地址仅允许本机回环地址（127.0.0.1 或 localhost）。".to_string());
    }
    let port = parsed.port().map(|p| format!(":{p}")).unwrap_or_default();
    let host_rendered = if host == "::1" { "[::1]" } else { host };
    Ok(format!("http://{host_rendered}{port}"))
}

/// 宽容解析 Magpie 返回的 JSON：支持顶层数组，也兼容 `{ quotas: [...] }` 或 `{ data: [...] }` 包装。
pub fn parse_quota_payload(raw: &str) -> Result<Vec<QuotaEntryDto>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let value: Value = serde_json::from_str(trimmed)
        .map_err(|error| format!("解析 Magpie 返回数据失败：{error}"))?;
    let array_value = if value.is_array() {
        value
    } else if let Some(inner) = value.get("quotas").filter(|v| v.is_array()) {
        inner.clone()
    } else if let Some(inner) = value.get("data").filter(|v| v.is_array()) {
        inner.clone()
    } else if value.is_null() {
        return Ok(Vec::new());
    } else {
        return Err("Magpie 返回格式不符合预期（需要数组或 quotas 字段）。".to_string());
    };
    let entries: Vec<QuotaEntryDto> = serde_json::from_value(array_value)
        .map_err(|error| format!("解析 Magpie 额度字段失败：{error}"))?;
    Ok(entries)
}

async fn fetch_via_http(endpoint: &str) -> Result<Vec<QuotaEntryDto>, String> {
    let url = format!("{endpoint}/v1/magpie/quotas");
    let client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .no_proxy()
        .build()
        .map_err(|error| format!("初始化 HTTP 客户端失败：{error}"))?;
    let response = client
        .get(&url)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|error| format!("无法连接本地网关 {url}：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("Magpie 网关返回异常状态码 HTTP {}。", response.status().as_u16()));
    }
    let body = response
        .text()
        .await
        .map_err(|error| format!("读取 Magpie 网关响应失败：{error}"))?;
    if body.len() > MAX_OUTPUT_BYTES {
        return Err("Magpie 返回数据超过大小上限（2 MiB）。".to_string());
    }
    parse_quota_payload(&body)
}

fn candidate_magpie_binaries() -> Vec<PathBuf> {
    let mut paths = vec![
        PathBuf::from("/opt/homebrew/bin/magpie"),
        PathBuf::from("/usr/local/bin/magpie"),
        PathBuf::from("/Applications/Magpie.app/Contents/MacOS/magpie"),
    ];
    if let Ok(home) = std::env::var("HOME") {
        let home_dir = PathBuf::from(home);
        paths.push(home_dir.join(".local/bin/magpie"));
        paths.push(home_dir.join(".cargo/bin/magpie"));
        paths.push(home_dir.join("Applications/Magpie.app/Contents/MacOS/magpie"));
    }
    paths
}

fn resolve_magpie_binary() -> Option<PathBuf> {
    if let Some(found) = candidate_magpie_binaries().into_iter().find(|path| path.is_file()) {
        return Some(found);
    }
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let candidate = dir.join("magpie");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn run_magpie_cli(binary: &Path) -> Result<Vec<QuotaEntryDto>, String> {
    let mut child = Command::new(binary)
        .args(["quota", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("无法启动 {}：{error}", binary.display()))?;

    let deadline = Instant::now() + CLI_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("执行 magpie quota --json 超时（8 秒）。".to_string());
                }
                std::thread::sleep(Duration::from_millis(60));
            }
            Err(error) => return Err(format!("等待 magpie 进程失败：{error}")),
        }
    };

    let mut stdout = Vec::new();
    if let Some(mut reader) = child.stdout.take() {
        reader
            .by_ref()
            .take((MAX_OUTPUT_BYTES + 1) as u64)
            .read_to_end(&mut stdout)
            .map_err(|error| format!("读取 magpie 输出失败：{error}"))?;
    }
    if stdout.len() > MAX_OUTPUT_BYTES {
        return Err("magpie quota 输出超过大小上限（2 MiB）。".to_string());
    }

    if !status.success() {
        let mut stderr = Vec::new();
        if let Some(mut reader) = child.stderr.take() {
            let _ = reader.by_ref().take(4096).read_to_end(&mut stderr);
        }
        let err_msg = String::from_utf8_lossy(&stderr).trim().to_string();
        let detail = if err_msg.is_empty() {
            format!("退出码 {}", status.code().unwrap_or(-1))
        } else {
            err_msg
        };
        return Err(format!("magpie quota --json 执行失败：{detail}"));
    }

    let raw = String::from_utf8_lossy(&stdout);
    parse_quota_payload(&raw)
}

/// 优先请求本机 Magpie HTTP 网关，失败后回退调用 `magpie quota --json`。
pub async fn fetch_quotas(raw_endpoint: &str) -> Result<QuotaSnapshotDto, String> {
    let endpoint = normalize_endpoint(raw_endpoint)?;
    match fetch_via_http(&endpoint).await {
        Ok(entries) => Ok(QuotaSnapshotDto {
            source: "http".to_string(),
            endpoint,
            fetched_at: Utc::now().to_rfc3339(),
            entries,
        }),
        Err(http_err) => {
            let cli_result = tauri::async_runtime::spawn_blocking(move || {
                let Some(binary) = resolve_magpie_binary() else {
                    return Err("未在常见路径或 PATH 中找到 magpie 命令。".to_string());
                };
                run_magpie_cli(&binary)
            })
            .await
            .map_err(|error| format!("调用 Magpie CLI 任务失败：{error}"))?;

            match cli_result {
                Ok(entries) => Ok(QuotaSnapshotDto {
                    source: "cli".to_string(),
                    endpoint,
                    fetched_at: Utc::now().to_rfc3339(),
                    entries,
                }),
                Err(cli_err) => Err(format!(
                    "未能获取 Magpie 额度数据。请确认 Magpie 已启动并登录 Google 账号。\n• 本地网关：{http_err}\n• CLI 回退：{cli_err}"
                )),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_endpoint_allows_loopback_and_rejects_remote() {
        assert_eq!(normalize_endpoint("").unwrap(), DEFAULT_MAGPIE_ENDPOINT);
        assert_eq!(normalize_endpoint("http://127.0.0.1:3425/").unwrap(), "http://127.0.0.1:3425");
        assert_eq!(normalize_endpoint("http://localhost:8080").unwrap(), "http://localhost:8080");
        assert_eq!(normalize_endpoint("http://[::1]:3425").unwrap(), "http://[::1]:3425");
        assert!(normalize_endpoint("https://127.0.0.1:3425").is_err());
        assert!(normalize_endpoint("http://example.com:3425").is_err());
        assert!(normalize_endpoint("not-a-url").is_err());
    }

    #[test]
    fn parse_quota_payload_handles_array_and_wrapped_object() {
        let sample = r#"[
          {
            "provider": "antigravity",
            "user": "demo@gmail.com",
            "kind": "subscription",
            "plan": "Google AI Pro",
            "windows": [
              {
                "name": "5h",
                "used": 32.5,
                "resetsAt": "2026-11-26T15:00:00Z",
                "barUsed": true
              },
              {
                "name": "Weekly",
                "used": 18,
                "limit": 100,
                "amount": 18,
                "unit": "%",
                "aside": false
              }
            ]
          },
          {
            "provider": "gemini",
            "plan": "CLI",
            "error": "token expired"
          }
        ]"#;
        let parsed = parse_quota_payload(sample).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].provider, "antigravity");
        assert_eq!(parsed[0].plan.as_deref(), Some("Google AI Pro"));
        assert_eq!(parsed[0].windows.len(), 2);
        assert_eq!(parsed[0].windows[0].name, "5h");
        assert_eq!(parsed[0].windows[0].used, 32.5);
        assert!(parsed[0].windows[0].bar_used);
        assert_eq!(parsed[1].error.as_deref(), Some("token expired"));

        let wrapped = format!(r#"{{"quotas": {sample}}}"#);
        assert_eq!(parse_quota_payload(&wrapped).unwrap().len(), 2);
        assert!(parse_quota_payload("").unwrap().is_empty());
    }
}
