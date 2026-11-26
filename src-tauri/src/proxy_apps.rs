use crate::telemetry::{parse_scutil_proxy, ProxyTelemetryDto};
use serde::Serialize;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const DEFAULT_NO_PROXY: &str = "localhost,127.0.0.1,::1,.local,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";

#[derive(Debug, Clone, Copy)]
struct ProxyAppSpec {
    id: &'static str,
    name: &'static str,
    bundle_id: &'static str,
    app_path: &'static str,
    executable_rel: &'static str,
}

const PROXY_APPS: &[ProxyAppSpec] = &[
    ProxyAppSpec {
        id: "antigravity",
        name: "Antigravity",
        bundle_id: "com.google.antigravity",
        app_path: "/Applications/Antigravity.app",
        executable_rel: "Contents/MacOS/Antigravity",
    },
    ProxyAppSpec {
        id: "antigravity-ide",
        name: "Antigravity IDE",
        bundle_id: "com.google.antigravity-ide",
        app_path: "/Applications/Antigravity IDE.app",
        executable_rel: "Contents/MacOS/Electron",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyAppStatusDto {
    pub id: String,
    pub name: String,
    pub installed: bool,
    pub running: bool,
}

fn find_spec(id: &str) -> Result<&'static ProxyAppSpec, String> {
    PROXY_APPS
        .iter()
        .find(|spec| spec.id == id)
        .ok_or_else(|| format!("不支持的代理启动应用：{id}"))
}

fn binary_path_for(spec: &ProxyAppSpec) -> PathBuf {
    Path::new(spec.app_path).join(spec.executable_rel)
}

fn read_ps_commands() -> Result<String, String> {
    let output = Command::new("/bin/ps")
        .args(["-axo", "comm="])
        .output()
        .map_err(|error| format!("读取本机运行中应用失败：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "读取本机运行中应用失败。".to_string()
        } else {
            format!("读取本机运行中应用失败：{stderr}")
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn is_binary_running(ps_output: &str, binary_path: &str) -> bool {
    ps_output.lines().any(|line| line.trim() == binary_path)
}

fn read_system_proxy() -> Result<ProxyTelemetryDto, String> {
    let output = Command::new("/usr/sbin/scutil")
        .arg("--proxy")
        .output()
        .map_err(|error| format!("读取系统代理状态失败：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "读取系统代理状态失败。".to_string()
        } else {
            format!("读取系统代理状态失败：{stderr}")
        });
    }
    let raw = String::from_utf8_lossy(&output.stdout);
    Ok(parse_scutil_proxy(&raw))
}

fn build_proxy_env(proxy: &ProxyTelemetryDto) -> Result<Vec<(&'static str, String)>, String> {
    if !proxy.enabled {
        return Err("当前未开启系统代理，请先开启系统代理后再启动。".to_string());
    }
    let http_url = proxy
        .http_proxy
        .as_deref()
        .or(proxy.https_proxy.as_deref());
    let https_url = proxy
        .https_proxy
        .as_deref()
        .or(proxy.http_proxy.as_deref());
    let all_url = proxy
        .socks_proxy
        .as_deref()
        .or(https_url)
        .or(http_url);

    let mut envs: Vec<(&'static str, String)> = Vec::new();
    if let Some(url) = http_url {
        envs.push(("HTTP_PROXY", url.to_string()));
        envs.push(("http_proxy", url.to_string()));
    }
    if let Some(url) = https_url {
        envs.push(("HTTPS_PROXY", url.to_string()));
        envs.push(("https_proxy", url.to_string()));
    }
    if let Some(url) = all_url {
        envs.push(("ALL_PROXY", url.to_string()));
        envs.push(("all_proxy", url.to_string()));
    }
    if envs.is_empty() {
        return Err("未解析到可用的系统代理端口，请检查代理配置。".to_string());
    }
    envs.push(("NODE_USE_ENV_PROXY", "1".to_string()));
    envs.push(("NO_PROXY", DEFAULT_NO_PROXY.to_string()));
    envs.push(("no_proxy", DEFAULT_NO_PROXY.to_string()));
    Ok(envs)
}

fn wait_for_running_state(binary_path: &str, expected: bool, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(ps) = read_ps_commands() {
            if is_binary_running(&ps, binary_path) == expected {
                return true;
            }
        }
        thread::sleep(Duration::from_millis(150));
    }
    false
}

pub fn list_statuses() -> Result<Vec<ProxyAppStatusDto>, String> {
    let ps_output = read_ps_commands()?;
    Ok(PROXY_APPS
        .iter()
        .map(|spec| {
            let binary = binary_path_for(spec);
            let installed = binary.is_file();
            let running = installed
                && binary
                    .to_str()
                    .map(|path| is_binary_running(&ps_output, path))
                    .unwrap_or(false);
            ProxyAppStatusDto {
                id: spec.id.to_string(),
                name: spec.name.to_string(),
                installed,
                running,
            }
        })
        .collect())
}

fn build_launch_args(envs: &[(&'static str, String)]) -> Vec<String> {
    let mut args = vec![
        "-lic".to_string(),
        r#"exec /usr/bin/env -u DOCKYARD_TARGET_BIN "$@" "$DOCKYARD_TARGET_BIN""#.to_string(),
        "_".to_string(),
    ];
    for (key, value) in envs {
        args.push(format!("{key}={value}"));
    }
    args
}

const CLEAN_BASE_ENV_KEYS: &[&str] = &[
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    "SSH_AUTH_SOCK",
    "__CF_USER_TEXT_ENCODING",
    "LANG",
];

pub fn launch(id: &str) -> Result<Vec<ProxyAppStatusDto>, String> {
    let spec = find_spec(id)?;
    let binary = binary_path_for(spec);
    if !binary.is_file() {
        return Err(format!("未在 /Applications 中找到 {}。", spec.name));
    }
    let binary_str = binary
        .to_str()
        .ok_or_else(|| format!("{} 路径包含无效字符。", spec.name))?;

    let proxy = read_system_proxy()?;
    let envs = build_proxy_env(&proxy)?;

    let ps_output = read_ps_commands()?;
    if is_binary_running(&ps_output, binary_str) {
        return list_statuses();
    }

    let mut command = Command::new("/bin/zsh");
    // 使用干净的基础环境，避免继承外部终端/IDE/Agent 注入的 ANTIGRAVITY_* 等内部变量。
    command.env_clear();
    for key in CLEAN_BASE_ENV_KEYS {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    if std::env::var_os("LANG").is_none() {
        command.env("LANG", "zh_CN.UTF-8");
    }
    command
        .env("PATH", "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")
        .env("TERM", "xterm-256color")
        .env("DOCKYARD_TARGET_BIN", binary_str)
        .args(build_launch_args(&envs))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    // 脱离 Dockyard 进程会话，确保与终端后台启动一致，且重启 Dockyard 不影响已启动应用。
    unsafe {
        command.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    command
        .spawn()
        .map_err(|error| format!("启动 {} 失败：{error}", spec.name))?;

    let _ = wait_for_running_state(binary_str, true, Duration::from_secs(5));
    list_statuses()
}

pub fn quit(id: &str) -> Result<Vec<ProxyAppStatusDto>, String> {
    let spec = find_spec(id)?;
    let binary = binary_path_for(spec);
    let binary_str = binary
        .to_str()
        .ok_or_else(|| format!("{} 路径包含无效字符。", spec.name))?;

    let ps_output = read_ps_commands()?;
    if !is_binary_running(&ps_output, binary_str) {
        return list_statuses();
    }

    let script = format!("tell application id \"{}\" to quit", spec.bundle_id);
    let output = Command::new("/usr/bin/osascript")
        .args(["-e", &script])
        .output()
        .map_err(|error| format!("退出 {} 失败：{error}", spec.name))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("未能优雅退出 {}。", spec.name)
        } else {
            format!("未能优雅退出 {}：{stderr}", spec.name)
        });
    }

    let stopped = wait_for_running_state(binary_str, false, Duration::from_secs(8));
    if !stopped {
        return Err(format!(
            "已向 {} 发送退出请求，但应用仍在运行（可能有未保存内容待确认）。",
            spec.name
        ));
    }
    list_statuses()
}

pub fn restart(id: &str) -> Result<Vec<ProxyAppStatusDto>, String> {
    let spec = find_spec(id)?;
    let binary = binary_path_for(spec);
    if !binary.is_file() {
        return Err(format!("未在 /Applications 中找到 {}。", spec.name));
    }
    let proxy = read_system_proxy()?;
    let _ = build_proxy_env(&proxy)?;

    let _ = quit(id)?;
    launch(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_antigravity_and_ide_processes() {
        let sample = "\
/Applications/Antigravity.app/Contents/MacOS/Antigravity
/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper
/Applications/Antigravity IDE.app/Contents/Frameworks/Antigravity IDE Helper.app/Contents/MacOS/Antigravity IDE Helper
";
        assert!(is_binary_running(
            sample,
            "/Applications/Antigravity.app/Contents/MacOS/Antigravity"
        ));
        assert!(!is_binary_running(
            sample,
            "/Applications/Antigravity IDE.app/Contents/MacOS/Electron"
        ));
    }

    #[test]
    fn builds_proxy_env_from_http_and_socks() {
        let proxy = ProxyTelemetryDto {
            enabled: true,
            http_proxy: Some("http://127.0.0.1:7890".to_string()),
            https_proxy: Some("http://127.0.0.1:7890".to_string()),
            socks_proxy: Some("socks5://127.0.0.1:7890".to_string()),
            summary: "127.0.0.1:7890".to_string(),
            export_command: None,
        };
        let envs = build_proxy_env(&proxy).expect("enabled proxy should build env");
        assert!(envs.contains(&("HTTP_PROXY", "http://127.0.0.1:7890".to_string())));
        assert!(envs.contains(&("HTTPS_PROXY", "http://127.0.0.1:7890".to_string())));
        assert!(envs.contains(&("ALL_PROXY", "socks5://127.0.0.1:7890".to_string())));
        assert!(envs.contains(&("NODE_USE_ENV_PROXY", "1".to_string())));
        assert!(envs.contains(&("NO_PROXY", DEFAULT_NO_PROXY.to_string())));
    }

    #[test]
    fn rejects_disabled_proxy() {
        let proxy = ProxyTelemetryDto {
            enabled: false,
            http_proxy: None,
            https_proxy: None,
            socks_proxy: None,
            summary: "代理未开启".to_string(),
            export_command: None,
        };
        assert!(build_proxy_env(&proxy).is_err());
    }

    #[test]
    fn rejects_unknown_app_id() {
        assert!(find_spec("unknown").is_err());
        assert_eq!(find_spec("antigravity").unwrap().name, "Antigravity");
        assert_eq!(find_spec("antigravity-ide").unwrap().name, "Antigravity IDE");
    }
}
