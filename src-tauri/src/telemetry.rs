use crate::process::{self, RuntimeState};
use chrono::{DateTime, Duration, Local, NaiveDate};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct CpuTicks {
    user: u64,
    system: u64,
    idle: u64,
    nice: u64,
}

#[cfg(target_os = "macos")]
fn read_mach_cpu_ticks() -> Option<CpuTicks> {
    const HOST_CPU_LOAD_INFO: i32 = 3;
    const HOST_CPU_LOAD_INFO_COUNT: u32 = 4;
    extern "C" {
        fn mach_host_self() -> u32;
        fn host_statistics(
            host_priv: u32,
            flavor: i32,
            host_info_out: *mut u32,
            host_info_out_cnt: *mut u32,
        ) -> i32;
    }
    let mut info = [0u32; 4];
    let mut count = HOST_CPU_LOAD_INFO_COUNT;
    let kr = unsafe {
        host_statistics(
            mach_host_self(),
            HOST_CPU_LOAD_INFO,
            info.as_mut_ptr(),
            &mut count,
        )
    };
    if kr != 0 {
        return None;
    }
    Some(CpuTicks {
        user: info[0] as u64,
        system: info[1] as u64,
        idle: info[2] as u64,
        nice: info[3] as u64,
    })
}

#[cfg(not(target_os = "macos"))]
fn read_mach_cpu_ticks() -> Option<CpuTicks> {
    None
}

pub(crate) fn compute_cpu_delta(prev: CpuTicks, curr: CpuTicks) -> (f64, f64, f64) {
    let du = curr.user.saturating_sub(prev.user) + curr.nice.saturating_sub(prev.nice);
    let ds = curr.system.saturating_sub(prev.system);
    let di = curr.idle.saturating_sub(prev.idle);
    let total = du + ds + di;
    if total == 0 {
        return (0.0, 0.0, 0.0);
    }
    let user_pct = (((du as f64 / total as f64) * 1000.0).round() / 10.0).clamp(0.0, 100.0);
    let sys_pct = (((ds as f64 / total as f64) * 1000.0).round() / 10.0).clamp(0.0, 100.0);
    let total_pct = ((user_pct + sys_pct) * 10.0).round() / 10.0;
    (total_pct.min(100.0), user_pct, sys_pct)
}

fn sample_cpu_usage() -> (f64, f64, f64) {
    static PREV_TICKS: OnceLock<Mutex<Option<CpuTicks>>> = OnceLock::new();
    let lock = PREV_TICKS.get_or_init(|| Mutex::new(None));
    let mut guard = match lock.lock() {
        Ok(g) => g,
        Err(_) => return (0.0, 0.0, 0.0),
    };
    let Some(curr) = read_mach_cpu_ticks() else {
        return (0.0, 0.0, 0.0);
    };
    if let Some(prev) = *guard {
        *guard = Some(curr);
        let res = compute_cpu_delta(prev, curr);
        if res.0 > 0.0 || curr.idle > prev.idle {
            return res;
        }
    }
    // 首次采样无历史基准：短暂停 120ms 采集真实瞬时差值，避免用开机累计均值或 loadavg 失真
    drop(guard);
    std::thread::sleep(std::time::Duration::from_millis(120));
    let Some(curr2) = read_mach_cpu_ticks() else {
        return (0.0, 0.0, 0.0);
    };
    if let Ok(mut g) = lock.lock() {
        *g = Some(curr2);
    }
    compute_cpu_delta(curr, curr2)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryTelemetryDto {
    pub total_bytes: u64,
    pub active_bytes: u64,
    pub wired_bytes: u64,
    pub compressed_bytes: u64,
    pub free_bytes: u64,
    pub used_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskTelemetryDto {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub used_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryTelemetryDto {
    pub percent: u32,
    pub state: String,
    pub power_source: String,
    pub remaining: Option<String>,
    pub health_percent: Option<u32>,
    pub cycle_count: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyTelemetryDto {
    pub enabled: bool,
    pub http_proxy: Option<String>,
    pub https_proxy: Option<String>,
    pub socks_proxy: Option<String>,
    pub summary: String,
    pub export_command: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkTelemetryDto {
    pub local_ip: Option<String>,
    pub wifi_name: Option<String>,
    pub interface_name: Option<String>,
    pub proxy: ProxyTelemetryDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyMetricDto {
    pub date: String,
    pub weekday: String,
    pub value: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageTelemetryDto {
    pub db_bytes: u64,
    pub clipboard_bytes: u64,
    pub memos_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCountsDto {
    pub total_projects: u64,
    pub runnable_projects: u64,
    pub attention_projects: u64,
    pub ignored_projects: u64,
    pub pinned_clipboard: u64,
    pub recent_clipboard: u64,
    pub reminders_enabled: u64,
    pub reminders_total: u64,
    pub exported_memos: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewTelemetryDto {
    pub chip_model: String,
    pub os_version: String,
    pub host_name: String,
    pub uptime_seconds: u64,
    pub cpu_load_1m: f64,
    pub cpu_load_5m: f64,
    pub cpu_load_15m: f64,
    pub cpu_cores: u32,
    pub cpu_percent: f64,
    pub cpu_user_percent: f64,
    pub cpu_sys_percent: f64,
    pub memory: MemoryTelemetryDto,
    pub disk: DiskTelemetryDto,
    pub battery: Option<BatteryTelemetryDto>,
    pub network: NetworkTelemetryDto,
    pub daily_activity: Vec<DailyMetricDto>,
    pub daily_runtime_minutes: Vec<DailyMetricDto>,
    pub storage: StorageTelemetryDto,
    pub workspace_counts: WorkspaceCountsDto,
}

fn run_fixed(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

pub(crate) fn parse_boottime_seconds(raw: &str, now_unix: i64) -> Option<u64> {
    let sec_part = raw.split("sec =").nth(1)?;
    let sec_str = sec_part.split(',').next()?.trim();
    let boot_sec = sec_str.parse::<i64>().ok()?;
    Some(now_unix.saturating_sub(boot_sec).max(0) as u64)
}

pub(crate) fn parse_loadavg(raw: &str) -> (f64, f64, f64) {
    let cleaned = raw.replace(['{', '}'], " ");
    let mut parts = cleaned.split_whitespace().filter_map(|p| p.parse::<f64>().ok());
    let l1 = parts.next().unwrap_or(0.0);
    let l5 = parts.next().unwrap_or(0.0);
    let l15 = parts.next().unwrap_or(0.0);
    (l1, l5, l15)
}

pub(crate) fn parse_vm_stat(raw: &str, total_bytes: u64) -> MemoryTelemetryDto {
    let mut page_size: u64 = 16384;
    let mut active_pages: u64 = 0;
    let mut wired_pages: u64 = 0;
    let mut compressed_pages: u64 = 0;
    let mut speculative_pages: u64 = 0;

    for line in raw.lines() {
        if let Some(rest) = line.split("page size of ").nth(1) {
            if let Some(num) = rest.split_whitespace().next() {
                if let Ok(parsed) = num.parse::<u64>() {
                    page_size = parsed;
                }
            }
            continue;
        }
        let mut kv = line.splitn(2, ':');
        let Some(key) = kv.next() else { continue };
        let Some(val) = kv.next() else { continue };
        let count = val.trim().trim_end_matches('.').parse::<u64>().unwrap_or(0);
        match key.trim() {
            "Pages active" => active_pages = count,
            "Pages wired down" => wired_pages = count,
            "Pages occupied by compressor" => compressed_pages = count,
            "Pages speculative" => speculative_pages = count,
            _ => {}
        }
    }

    let active_bytes = (active_pages + speculative_pages).saturating_mul(page_size);
    let wired_bytes = wired_pages.saturating_mul(page_size);
    let compressed_bytes = compressed_pages.saturating_mul(page_size);
    let used = active_bytes
        .saturating_add(wired_bytes)
        .saturating_add(compressed_bytes)
        .min(total_bytes);
    let free_bytes = total_bytes.saturating_sub(used);
    let used_percent = if total_bytes > 0 {
        ((used as f64 / total_bytes as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };

    MemoryTelemetryDto {
        total_bytes,
        active_bytes,
        wired_bytes,
        compressed_bytes,
        free_bytes,
        used_percent,
    }
}

pub(crate) fn parse_df_k(raw: &str) -> DiskTelemetryDto {
    let mut lines = raw.lines();
    let _header = lines.next();
    if let Some(line) = lines.next() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 4 {
            let total_k = cols[1].parse::<u64>().unwrap_or(0);
            let avail_k = cols[3].parse::<u64>().unwrap_or(0);
            let total_bytes = total_k.saturating_mul(1024);
            let available_bytes = avail_k.saturating_mul(1024).min(total_bytes);
            let used_bytes = total_bytes.saturating_sub(available_bytes);
            let used_percent = if total_bytes > 0 {
                ((used_bytes as f64 / total_bytes as f64) * 1000.0).round() / 10.0
            } else {
                0.0
            };
            return DiskTelemetryDto {
                total_bytes,
                used_bytes,
                available_bytes,
                used_percent,
            };
        }
    }
    DiskTelemetryDto {
        total_bytes: 0,
        used_bytes: 0,
        available_bytes: 0,
        used_percent: 0.0,
    }
}

pub(crate) fn parse_ioreg_battery_health(raw: &str) -> (Option<u32>, Option<u32>) {
    let mut nominal: Option<u64> = None;
    let mut raw_max: Option<u64> = None;
    let mut design: Option<u64> = None;
    let mut cycles: Option<u32> = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        // Skip nested dictionary lines like "BatteryData" = {...}
        if trimmed.contains('{') {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("\"NominalChargeCapacity\" =") {
            nominal = rest.trim().parse::<u64>().ok();
        } else if let Some(rest) = trimmed.strip_prefix("\"AppleRawMaxCapacity\" =") {
            raw_max = rest.trim().parse::<u64>().ok();
        } else if let Some(rest) = trimmed.strip_prefix("\"DesignCapacity\" =") {
            design = rest.trim().parse::<u64>().ok();
        } else if let Some(rest) = trimmed.strip_prefix("\"CycleCount\" =") {
            cycles = rest.trim().parse::<u32>().ok();
        }
    }

    let health = match (nominal.or(raw_max), design) {
        (Some(max_cap), Some(design_cap)) if design_cap > 0 => {
            let pct = ((max_cap as f64 / design_cap as f64) * 100.0).round() as u32;
            Some(pct.min(100))
        }
        _ => None,
    };
    (health, cycles)
}

pub(crate) fn parse_pmset_batt(raw: &str, health_percent: Option<u32>, cycle_count: Option<u32>) -> Option<BatteryTelemetryDto> {
    let mut lines = raw.lines();
    let first = lines.next()?;
    let power_source = if first.contains("AC Power") {
        "交流电源".to_string()
    } else if first.contains("Battery Power") {
        "电池供电".to_string()
    } else {
        "未知电源".to_string()
    };

    let batt_line = lines.find(|l| l.contains("InternalBattery"))?;
    let after_tab = batt_line.split('\t').nth(1).unwrap_or(batt_line);
    let parts: Vec<&str> = after_tab.split(';').map(|s| s.trim()).collect();
    let percent = parts
        .first()?
        .trim_end_matches('%')
        .parse::<u32>()
        .ok()?;
    let state_raw = parts.get(1).copied().unwrap_or("").to_lowercase();
    let state = if state_raw.contains("discharging") {
        "discharging"
    } else if state_raw.contains("charged") {
        "charged"
    } else if state_raw.contains("charging") {
        "charging"
    } else {
        "ac"
    }
    .to_string();

    let remaining = parts.get(2).and_then(|s| {
        let token = s.split_whitespace().next()?;
        if token.contains(':') && token != "0:00" {
            Some(token.to_string())
        } else {
            None
        }
    });

    Some(BatteryTelemetryDto {
        percent,
        state,
        power_source,
        remaining,
        health_percent,
        cycle_count,
    })
}

pub(crate) fn parse_wifi_name(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("Current Wi-Fi Network:") {
        let name = rest.trim();
        if !name.is_empty() && name != "<redacted>" {
            return Some(name.to_string());
        }
    }
    // Also support `ipconfig getsummary en0` format: "  SSID : MyWifi"
    for line in trimmed.lines() {
        let l = line.trim();
        if let Some(rest) = l.strip_prefix("SSID :") {
            let name = rest.trim();
            if !name.is_empty() && name != "<redacted>" {
                return Some(name.to_string());
            }
        }
    }
    None
}

pub(crate) fn parse_scutil_proxy(raw: &str) -> ProxyTelemetryDto {
    let mut http_en = false;
    let mut http_host: Option<String> = None;
    let mut http_port: Option<String> = None;
    let mut https_en = false;
    let mut https_host: Option<String> = None;
    let mut https_port: Option<String> = None;
    let mut socks_en = false;
    let mut socks_host: Option<String> = None;
    let mut socks_port: Option<String> = None;

    for line in raw.lines() {
        let mut parts = line.splitn(2, ':');
        let Some(k) = parts.next().map(str::trim) else { continue };
        let Some(v) = parts.next().map(str::trim) else { continue };
        match k {
            "HTTPEnable" => http_en = v == "1",
            "HTTPProxy" => if !v.is_empty() { http_host = Some(v.to_string()) },
            "HTTPPort" => if !v.is_empty() && v != "0" { http_port = Some(v.to_string()) },
            "HTTPSEnable" => https_en = v == "1",
            "HTTPSProxy" => if !v.is_empty() { https_host = Some(v.to_string()) },
            "HTTPSPort" => if !v.is_empty() && v != "0" { https_port = Some(v.to_string()) },
            "SOCKSEnable" => socks_en = v == "1",
            "SOCKSProxy" => if !v.is_empty() { socks_host = Some(v.to_string()) },
            "SOCKSPort" => if !v.is_empty() && v != "0" { socks_port = Some(v.to_string()) },
            _ => {}
        }
    }

    let fmt = |en: bool, host: Option<String>, port: Option<String>, scheme: &str| -> Option<String> {
        if !en { return None; }
        let h = host?;
        Some(match port {
            Some(p) => format!("{scheme}://{h}:{p}"),
            None => format!("{scheme}://{h}"),
        })
    };

    let http_proxy = fmt(http_en, http_host.clone(), http_port.clone(), "http");
    let https_proxy = fmt(https_en, https_host.clone(), https_port.clone(), "http");
    let socks_proxy = fmt(socks_en, socks_host.clone(), socks_port.clone(), "socks5");

    let mut exports = Vec::new();
    if let Some(ref u) = https_proxy { exports.push(format!("https_proxy={u}")); }
    if let Some(ref u) = http_proxy { exports.push(format!("http_proxy={u}")); }
    if let Some(ref u) = socks_proxy { exports.push(format!("all_proxy={u}")); }

    let enabled = !exports.is_empty();
    let summary = if let Some((h, p)) = https_en.then_some((https_host, https_port))
        .or_else(|| http_en.then_some((http_host, http_port)))
        .or_else(|| socks_en.then_some((socks_host, socks_port)))
        .and_then(|(h, p)| h.map(|host| (host, p)))
    {
        match p {
            Some(port) => format!("{h}:{port}"),
            None => h,
        }
    } else {
        "未开启".to_string()
    };

    let export_command = if enabled {
        Some(format!("export {}", exports.join(" ")))
    } else {
        None
    };

    ProxyTelemetryDto {
        enabled,
        http_proxy,
        https_proxy,
        socks_proxy,
        summary,
        export_command,
    }
}

pub(crate) fn parse_preferred_wifi(raw: &str) -> Option<String> {
    raw.lines()
        .skip(1)
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(ToString::to_string)
}

fn detect_network() -> NetworkTelemetryDto {
    let mut local_ip: Option<String> = None;
    let mut interface_name: Option<String> = None;

    for iface in ["en0", "en1", "en2", "en3"] {
        if let Some(ip) = run_fixed("/usr/sbin/ipconfig", &["getifaddr", iface]) {
            let trimmed = ip.trim();
            if !trimmed.is_empty() {
                local_ip = Some(trimmed.to_string());
                interface_name = Some(iface.to_string());
                break;
            }
        }
    }

    let wifi_iface = interface_name.as_deref().unwrap_or("en0");
    let summary_raw = run_fixed("/usr/sbin/ipconfig", &["getsummary", wifi_iface]);
    let is_active_wifi = summary_raw
        .as_deref()
        .map(|s| s.contains("InterfaceType : WiFi") && s.contains("LinkStatusActive : TRUE"))
        .unwrap_or(false);

    let wifi_name = run_fixed("/usr/sbin/networksetup", &["-getairportnetwork", wifi_iface])
        .and_then(|raw| parse_wifi_name(&raw))
        .or_else(|| summary_raw.as_deref().and_then(parse_wifi_name))
        .or_else(|| {
            if is_active_wifi {
                run_fixed("/usr/sbin/networksetup", &["-listpreferredwirelessnetworks", wifi_iface])
                    .and_then(|raw| parse_preferred_wifi(&raw))
            } else {
                None
            }
        });

    let proxy = run_fixed("/usr/sbin/scutil", &["--proxy"])
        .map(|raw| parse_scutil_proxy(&raw))
        .unwrap_or(ProxyTelemetryDto {
            enabled: false,
            http_proxy: None,
            https_proxy: None,
            socks_proxy: None,
            summary: "未开启".to_string(),
            export_command: None,
        });

    NetworkTelemetryDto {
        local_ip,
        wifi_name,
        interface_name,
        proxy,
    }
}

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                total = total.saturating_add(dir_size(&p));
            }
        }
    }
    total
}

fn count_markdown_files(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| entry.path().extension().and_then(|e| e.to_str()) == Some("md"))
        .count() as u64
}

fn weekday_cn(date: NaiveDate) -> String {
    use chrono::Datelike;
    match date.weekday() {
        chrono::Weekday::Mon => "一",
        chrono::Weekday::Tue => "二",
        chrono::Weekday::Wed => "三",
        chrono::Weekday::Thu => "四",
        chrono::Weekday::Fri => "五",
        chrono::Weekday::Sat => "六",
        chrono::Weekday::Sun => "日",
    }
    .to_string()
}

fn last_seven_days(today: NaiveDate) -> Vec<NaiveDate> {
    (0..7).rev().map(|offset| today - Duration::days(offset)).collect()
}

fn query_count(conn: &Connection, sql: &str) -> u64 {
    conn.query_row(sql, [], |row| row.get::<_, i64>(0))
        .unwrap_or(0)
        .max(0) as u64
}

#[derive(Default)]
pub struct OverviewSampler {
    recent: Mutex<Option<(Instant, OverviewTelemetryDto)>>,
}

impl OverviewSampler {
    pub fn sample(
        &self,
        db: &Mutex<Connection>,
        runtime: &Arc<RuntimeState>,
        data_dir: &Path,
    ) -> Result<OverviewTelemetryDto, String> {
        // 主窗口与快捷面板可以同时采样。复用同一轮采集，锁仅用于遥测。
        let mut recent = self.recent.lock().map_err(|_| "无法锁定系统采样。".to_string())?;
        if let Some((at, data)) = recent.as_ref() {
            if at.elapsed() < std::time::Duration::from_millis(500) {
                return Ok(data.clone());
            }
        }
        let data = collect_overview_telemetry(db, runtime, data_dir)?;
        *recent = Some((Instant::now(), data.clone()));
        Ok(data)
    }
}

struct MachineInfo {
    chip_model: String,
    os_version: String,
    boot_time: Option<String>,
    cpu_cores: u32,
    total_mem: u64,
}

fn machine_info() -> &'static MachineInfo {
    static MACHINE: OnceLock<MachineInfo> = OnceLock::new();
    MACHINE.get_or_init(|| MachineInfo {
        chip_model: run_fixed("/usr/sbin/sysctl", &["-n", "machdep.cpu.brand_string"])
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Apple Silicon".to_string()),
        os_version: run_fixed("/usr/bin/sw_vers", &["-productVersion"])
            .map(|s| format!("macOS {}", s.trim()))
            .unwrap_or_else(|| "macOS".to_string()),
        boot_time: run_fixed("/usr/sbin/sysctl", &["-n", "kern.boottime"]),
        cpu_cores: run_fixed("/usr/sbin/sysctl", &["-n", "hw.ncpu"])
            .and_then(|raw| raw.trim().parse::<u32>().ok())
            .filter(|&count| count > 0)
            .unwrap_or(1),
        total_mem: run_fixed("/usr/sbin/sysctl", &["-n", "hw.memsize"])
            .and_then(|raw| raw.trim().parse::<u64>().ok())
            .unwrap_or(0),
    })
}

fn collect_overview_telemetry(
    db: &Mutex<Connection>,
    runtime: &Arc<RuntimeState>,
    data_dir: &Path,
) -> Result<OverviewTelemetryDto, String> {
    let now = Local::now();
    let machine = machine_info();

    let host_name = run_fixed("/usr/sbin/scutil", &["--get", "LocalHostName"])
        .map(|s| format!("{}.local", s.trim()))
        .filter(|s| s != ".local")
        .unwrap_or_else(|| "Mac.local".to_string());

    let uptime_seconds = machine
        .boot_time
        .as_deref()
        .and_then(|raw| parse_boottime_seconds(raw, now.timestamp()))
        .unwrap_or(0);

    let (cpu_load_1m, cpu_load_5m, cpu_load_15m) =
        run_fixed("/usr/sbin/sysctl", &["-n", "vm.loadavg"])
            .map(|raw| parse_loadavg(&raw))
            .unwrap_or((0.0, 0.0, 0.0));

    let (cpu_percent, cpu_user_percent, cpu_sys_percent) = sample_cpu_usage();

    let total_mem = machine.total_mem;
    let memory = run_fixed("/usr/bin/vm_stat", &[])
        .map(|raw| parse_vm_stat(&raw, total_mem))
        .unwrap_or(MemoryTelemetryDto {
            total_bytes: total_mem,
            active_bytes: 0,
            wired_bytes: 0,
            compressed_bytes: 0,
            free_bytes: total_mem,
            used_percent: 0.0,
        });

    let disk = run_fixed("/bin/df", &["-k", "/System/Volumes/Data"])
        .or_else(|| run_fixed("/bin/df", &["-k", "/"]))
        .map(|raw| parse_df_k(&raw))
        .unwrap_or(DiskTelemetryDto {
            total_bytes: 0,
            used_bytes: 0,
            available_bytes: 0,
            used_percent: 0.0,
        });

    let (health_percent, cycle_count) = run_fixed("/usr/sbin/ioreg", &["-rn", "AppleSmartBattery"])
        .map(|raw| parse_ioreg_battery_health(&raw))
        .unwrap_or((None, None));
    let battery = run_fixed("/usr/bin/pmset", &["-g", "batt"])
        .and_then(|raw| parse_pmset_batt(&raw, health_percent, cycle_count));

    let network = detect_network();

    let mut db_bytes = 0u64;
    for name in ["dockyard.db", "dockyard.db-wal", "dockyard.db-shm"] {
        if let Ok(meta) = fs::metadata(data_dir.join(name)) {
            db_bytes = db_bytes.saturating_add(meta.len());
        }
    }
    let clipboard_bytes = dir_size(&data_dir.join("clipboard"));
    let memos_dir = data_dir.join("memos");
    let memos_bytes = dir_size(&memos_dir);
    let storage = StorageTelemetryDto {
        db_bytes,
        clipboard_bytes,
        memos_bytes,
        total_bytes: db_bytes.saturating_add(clipboard_bytes).saturating_add(memos_bytes),
    };

    let exported_memos = count_markdown_files(&memos_dir);
    let (daily_activity, daily_runtime_minutes, workspace_counts) = {
        let conn = db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        collect_workspace_metrics(&conn, runtime, now, exported_memos)
    };

    Ok(OverviewTelemetryDto {
        chip_model: machine.chip_model.clone(),
        os_version: machine.os_version.clone(),
        host_name,
        uptime_seconds,
        cpu_load_1m,
        cpu_load_5m,
        cpu_load_15m,
        cpu_cores: machine.cpu_cores,
        cpu_percent,
        cpu_user_percent,
        cpu_sys_percent,
        memory,
        disk,
        battery,
        network,
        daily_activity,
        daily_runtime_minutes,
        storage,
        workspace_counts,
    })
}

fn collect_workspace_metrics(
    conn: &Connection,
    runtime: &Arc<RuntimeState>,
    now: DateTime<Local>,
    exported_memos: u64,
) -> (Vec<DailyMetricDto>, Vec<DailyMetricDto>, WorkspaceCountsDto) {
    let today = now.date_naive();
    let first_day = today - Duration::days(6);
    let days = last_seven_days(today);
    let mut activity_by_day: HashMap<NaiveDate, u64> = HashMap::new();
    let mut runtime_sec_by_day: HashMap<NaiveDate, u64> = HashMap::new();

    if let Ok(mut stmt) = conn.prepare("SELECT created FROM clipboard_items") {
        if let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(0)) {
            for ts in rows.flatten() {
                if let Ok(dt) = DateTime::parse_from_rfc3339(&ts) {
                    let d = dt.with_timezone(&Local).date_naive();
                    *activity_by_day.entry(d).or_insert(0) += 1;
                }
            }
        }
    }

    // RFC3339 包含时区偏移。宽松的索引下界先跳过历史数据，
    // 再用本地日期精确过滤，兼容跨时区记录。
    let lower_bound = (first_day - Duration::days(2)).format("%Y-%m-%d").to_string();
    let sessions_sql = "SELECT project_id, started_at, ended_at FROM project_sessions WHERE started_at >= ?1";
    if let Ok(mut stmt) = conn.prepare(sessions_sql) {
        if let Ok(rows) = stmt.query_map([lower_bound], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        }) {
            for (project_id, started_raw, ended_raw) in rows.flatten() {
                let Ok(start_dt) = DateTime::parse_from_rfc3339(&started_raw) else {
                    continue;
                };
                let start_local = start_dt.with_timezone(&Local);
                let day = start_local.date_naive();
                if day < first_day || day > today {
                    continue;
                }
                *activity_by_day.entry(day).or_insert(0) += 1;

                let end_local = match ended_raw.and_then(|s| DateTime::parse_from_rfc3339(&s).ok()) {
                    Some(dt) => dt.with_timezone(&Local),
                    None if process::is_active(runtime, &project_id) => now,
                    None => start_local + Duration::minutes(1),
                };
                let secs = (end_local - start_local).num_seconds().max(0) as u64;
                *runtime_sec_by_day.entry(day).or_insert(0) += secs;
            }
        }
    }

    let daily_activity = days
        .iter()
        .map(|d| DailyMetricDto {
            date: d.format("%m-%d").to_string(),
            weekday: weekday_cn(*d),
            value: *activity_by_day.get(d).unwrap_or(&0),
        })
        .collect();

    let daily_runtime_minutes = days
        .iter()
        .map(|d| {
            let secs = *runtime_sec_by_day.get(d).unwrap_or(&0);
            let mins = if secs > 0 { ((secs + 59) / 60).max(1) } else { 0 };
            DailyMetricDto {
                date: d.format("%m-%d").to_string(),
                weekday: weekday_cn(*d),
                value: mins,
            }
        })
        .collect();

    let workspace_counts = WorkspaceCountsDto {
        total_projects: query_count(conn, "SELECT COUNT(*) FROM projects WHERE ignored = 0"),
        runnable_projects: query_count(conn, "SELECT COUNT(*) FROM projects WHERE ignored = 0 AND runnable = 1"),
        attention_projects: query_count(conn, "SELECT COUNT(*) FROM projects WHERE ignored = 0 AND runnable = 0"),
        ignored_projects: query_count(conn, "SELECT COUNT(*) FROM projects WHERE ignored = 1"),
        pinned_clipboard: query_count(conn, "SELECT COUNT(*) FROM clipboard_items WHERE pinned = 1"),
        recent_clipboard: query_count(conn, "SELECT COUNT(*) FROM clipboard_items WHERE pinned = 0"),
        reminders_enabled: query_count(conn, "SELECT COUNT(*) FROM reminders WHERE json_extract(config, '$.enabled') = 1"),
        reminders_total: query_count(conn, "SELECT COUNT(*) FROM reminders"),
        exported_memos: exported_memos,
    };

    (daily_activity, daily_runtime_minutes, workspace_counts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_uses_the_recent_week_and_reminder_config() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        crate::reminders::init(&conn).unwrap();
        conn.execute_batch(
            r#"INSERT INTO reminders (id, config) VALUES
                 ('one', '{"enabled":true}'),
                 ('two', '{"enabled":false}');
               INSERT INTO project_sessions (id, project_id, project_name, started_at, ended_at) VALUES
                 ('old', 'project', 'Demo', '2010-01-01T10:00:00+00:00', NULL);"#,
        )
        .unwrap();

        let now = Local::now();
        let earlier = now - Duration::minutes(1);
        conn.execute(
            "INSERT INTO project_sessions (id, project_id, project_name, started_at, ended_at) VALUES ('recent', 'project', 'Demo', ?1, ?2)",
            rusqlite::params![earlier.to_rfc3339(), now.to_rfc3339()],
        ).unwrap();

        let (activity, runtime, counts) =
            collect_workspace_metrics(&conn, &Arc::new(RuntimeState::default()), now, 0);
        assert_eq!(activity.iter().map(|day| day.value).sum::<u64>(), 1);
        assert_eq!(runtime.iter().map(|day| day.value).sum::<u64>(), 1);
        assert_eq!(counts.reminders_enabled, 1);
        assert_eq!(counts.reminders_total, 2);
    }

    #[test]
    fn parses_boottime_and_loadavg() {
        assert_eq!(parse_boottime_seconds("{ sec = 1000, usec = 500 } Thu Jan 1", 4600), Some(3600));
        let (l1, l5, l15) = parse_loadavg("{ 2.45 1.80 1.25 }");
        assert!((l1 - 2.45).abs() < 1e-6);
        assert!((l5 - 1.80).abs() < 1e-6);
        assert!((l15 - 1.25).abs() < 1e-6);
    }

    #[test]
    fn parses_vm_stat_and_df_and_battery() {
        let vm = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages active: 10000.\nPages wired down: 4000.\nPages occupied by compressor: 2000.\n";
        let mem = parse_vm_stat(vm, 32 * 1024 * 1024 * 1024);
        assert_eq!(mem.active_bytes, 10000 * 16384);

        let df = "Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted on\n/dev/disk3s5 1000 300 700 30% 1 2 0% /System/Volumes/Data\n";
        let disk = parse_df_k(df);
        assert_eq!(disk.total_bytes, 1000 * 1024);
        assert_eq!(disk.available_bytes, 700 * 1024);
        assert_eq!(disk.used_bytes, 300 * 1024);

        let ioreg = "  \"NominalChargeCapacity\" = 4524\n  \"DesignCapacity\" = 5103\n  \"CycleCount\" = 170\n";
        let (health, cycles) = parse_ioreg_battery_health(ioreg);
        assert_eq!(health, Some(89));
        assert_eq!(cycles, Some(170));

        let pmset = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true\n";
        let batt = parse_pmset_batt(pmset, health, cycles).unwrap();
        assert_eq!(batt.percent, 100);
        assert_eq!(batt.state, "charged");
        assert_eq!(batt.health_percent, Some(89));
        assert_eq!(batt.cycle_count, Some(170));

        assert_eq!(parse_wifi_name("Current Wi-Fi Network: Studio5G\n"), Some("Studio5G".to_string()));
        assert_eq!(parse_wifi_name("You are not associated with an AirPort network.\n"), None);
        assert_eq!(parse_preferred_wifi("Preferred networks on en0:\n\tnewhui10\n\thui10\n"), Some("newhui10".to_string()));

        let proxy_raw = "  HTTPEnable : 1\n  HTTPPort : 7890\n  HTTPProxy : 127.0.0.1\n  HTTPSEnable : 1\n  HTTPSPort : 7890\n  HTTPSProxy : 127.0.0.1\n  SOCKSEnable : 1\n  SOCKSPort : 7890\n  SOCKSProxy : 127.0.0.1\n";
        let proxy = parse_scutil_proxy(proxy_raw);
        assert!(proxy.enabled);
        assert_eq!(proxy.summary, "127.0.0.1:7890");
        assert!(proxy.export_command.unwrap().contains("https_proxy=http://127.0.0.1:7890"));
    }
}
