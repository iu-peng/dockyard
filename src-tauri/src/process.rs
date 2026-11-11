use crate::models::{LogLine, ProcessLogEvent, ProcessStateEvent, ProjectRecord};
use chrono::Local;
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader};
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const MAX_LOG_LINES: usize = 2_000;

#[derive(Debug, Clone)]
struct ManagedProcess {
    pid: u32,
    start_time: Option<String>,
    status: String,
    port: Option<u16>,
}

#[derive(Default)]
struct RuntimeInner {
    shutting_down: bool,
    processes: HashMap<String, ManagedProcess>,
    logs: HashMap<String, VecDeque<LogLine>>,
    last_commands: HashMap<String, String>,
}

#[derive(Default)]
pub struct RuntimeState {
    inner: Mutex<RuntimeInner>,
    yarn_cli: Mutex<Option<std::path::PathBuf>>,
}

pub fn set_yarn_cli(runtime: &Arc<RuntimeState>, path: std::path::PathBuf) {
    if let Ok(mut yarn_cli) = runtime.yarn_cli.lock() {
        *yarn_cli = Some(path);
    }
}

fn allows_yarn_classic(directory: &std::path::Path) -> bool {
    let manifest = std::fs::read(directory.join("package.json"))
        .ok().and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    match manifest.as_ref().and_then(|value| value.get("packageManager")) {
        None => true,
        Some(serde_json::Value::String(manager)) => manager == "yarn@1" || manager.starts_with("yarn@1."),
        Some(_) => false,
    }
}

pub trait ProcessEvents: Send + Sync + Clone + 'static {
    fn send_log(&self, event: ProcessLogEvent);
    fn send_state(&self, event: ProcessStateEvent);
}

impl ProcessEvents for AppHandle {
    fn send_log(&self, event: ProcessLogEvent) {
        let _ = self.emit("process-log", event);
    }

    fn send_state(&self, event: ProcessStateEvent) {
        let _ = self.emit("process-state", event);
    }
}

fn now() -> String {
    Local::now().format("%H:%M:%S").to_string()
}

fn push_log<E: ProcessEvents>(emitter: &E, runtime: &Arc<RuntimeState>, project_id: &str, text: String, tone: &str) {
    let line = LogLine { time: now(), text, tone: tone.to_string() };
    if let Ok(mut inner) = runtime.inner.lock() {
        let logs = inner.logs.entry(project_id.to_string()).or_default();
        if logs.len() >= MAX_LOG_LINES {
            logs.pop_front();
        }
        logs.push_back(line.clone());
    }
    emitter.send_log(ProcessLogEvent {
        project_id: project_id.to_string(),
        time: line.time,
        text: line.text,
        tone: line.tone,
    });
}

fn send_state<E: ProcessEvents>(emitter: &E, project_id: &str, status: &str, port: Option<u16>, exit_code: Option<i32>) {
    emitter.send_state(ProcessStateEvent {
        project_id: project_id.to_string(),
        status: status.to_string(),
        port,
        exit_code,
    });
}

pub fn last_command(runtime: &Arc<RuntimeState>, project_id: &str) -> Option<String> {
    runtime.inner.lock().ok()
        .and_then(|inner| inner.last_commands.get(project_id).cloned())
}

pub fn snapshot(runtime: &Arc<RuntimeState>, project_id: &str) -> (String, Option<u16>) {
    runtime.inner.lock().ok()
        .and_then(|inner| inner.processes.get(project_id).cloned())
        .map(|process| (process.status, process.port))
        .unwrap_or_else(|| ("stopped".to_string(), None))
}

pub fn logs_for(runtime: &Arc<RuntimeState>, project_id: &str) -> Vec<LogLine> {
    runtime.inner.lock().ok()
        .and_then(|inner| inner.logs.get(project_id).cloned())
        .map(|logs| logs.into_iter().collect())
        .unwrap_or_default()
}

pub fn clear_logs(runtime: &Arc<RuntimeState>, project_id: &str) {
    if let Ok(mut inner) = runtime.inner.lock() {
        inner.logs.remove(project_id);
    }
}

pub fn is_active(runtime: &Arc<RuntimeState>, project_id: &str) -> bool {
    runtime.inner.lock().ok()
        .map(|inner| inner.processes.contains_key(project_id))
        .unwrap_or(false)
}

/// Roots are bound to the actual OS launch identity, never just a reusable PID.
pub fn managed_roots(runtime: &Arc<RuntimeState>) -> Vec<(u32, String)> {
    runtime.inner.lock().ok().map(|inner| {
        inner.processes.values().filter_map(|process| {
            process.start_time.as_ref().map(|start| (process.pid, start.clone()))
        }).collect()
    }).unwrap_or_default()
}

pub fn has_active_processes(runtime: &Arc<RuntimeState>) -> bool {
    runtime.inner.lock().ok()
        .map(|inner| !inner.processes.is_empty())
        .unwrap_or(false)
}

// Login/interactive startup preserves the user's shell setup. The extra setup repairs
// GUI PATHs without searching other installed Node versions for a missing manager.
fn launch_script(command: &str) -> String {
    let explicit_nvm = command.split(['\n', ';']).any(|part| {
        let words = part.split_whitespace().collect::<Vec<_>>();
        words.first() == Some(&"nvm")
            && matches!(words.get(1), Some(&"use" | &"exec" | &"run"))
    });
    let setup = r#"
# Append fallbacks so shell-selected tools keep precedence.
typeset -U path
path+=("$HOME/.local/bin" "$HOME/.yarn/bin" "${PNPM_HOME:-$HOME/Library/pnpm}" "$HOME/.local/share/pnpm" "$HOME/.bun/bin" /opt/homebrew/bin /usr/local/bin /usr/bin /bin /usr/sbin /sbin)
export PATH
if ! typeset -f nvm >/dev/null; then
    export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
    for _dockyard_nvm in "$NVM_DIR/nvm.sh" /opt/homebrew/opt/nvm/nvm.sh /usr/local/opt/nvm/nvm.sh; do
        if [[ -s "$_dockyard_nvm" ]]; then
            source "$_dockyard_nvm" --no-use
            break
        fi
    done
fi
"#;
    let selection = if explicit_nvm { "" } else { r#"
_dockyard_directory="$PWD"
while [[ ! -f "$_dockyard_directory/.nvmrc" && "$_dockyard_directory" != / ]]; do
    _dockyard_directory="${_dockyard_directory:h}"
done
if [[ -f "$_dockyard_directory/.nvmrc" ]]; then
    if ! typeset -f nvm >/dev/null; then
        print -u2 -- "Project .nvmrc requires nvm, but nvm could not be loaded."
        exit 127
    fi
    if ! nvm use --silent; then
        print -u2 -- "Unable to activate the Node version requested by the project's .nvmrc. Install that version with nvm first."
        exit 127
    fi
elif ! command -v node >/dev/null && typeset -f nvm >/dev/null; then
    nvm use --silent default || exit 127
fi
"# };
    let yarn_fallback = r#"
# Resolve at invocation time: an explicit `nvm use` may change the active Node.
if (( ! ${+aliases[yarn]} && ! ${+functions[yarn]} )); then
    yarn() {
        local node_path="${commands[node]:-}"
        local yarn_path="${commands[yarn]:-}"
        if [[ -n "$yarn_path" ]]; then
            "$yarn_path" "$@"
            return $?
        fi
        if [[ -n "$node_path" && "${DOCKYARD_YARN_CLASSIC_ALLOWED:-}" == 1 && -f "${DOCKYARD_YARN_CLI:-}" ]]; then
            "$node_path" "$DOCKYARD_YARN_CLI" "$@"
            return $?
        fi
        if [[ -n "$node_path" && -x "${node_path:h}/corepack" ]]; then
            local corepack_path="${node_path:h}/corepack"
            local -x PATH="${node_path:h}:$PATH"
            local -x COREPACK_ENABLE_NETWORK=0 COREPACK_ENABLE_AUTO_PIN=0 COREPACK_DEFAULT_TO_LATEST=0 COREPACK_ENABLE_PROJECT_SPEC=1
            if ! "$corepack_path" yarn --version >/dev/null; then
                print -u2 -r -- "Yarn is missing for active Node: $node_path. Corepack could not resolve the project's Yarn from its offline cache. Select a Node version that already has the required Yarn; no download or installation was attempted."
                return 127
            fi
            "$corepack_path" yarn "$@"
        else
            print -u2 -r -- "Yarn is missing for active Node: ${node_path:-not found}; no Corepack exists beside it. Select a Node version that already has the required Yarn. Other Node installations were not searched."
            return 127
        fi
    }
fi
"#;
    format!("{setup}\n{selection}\n{yarn_fallback}\nset -e\n{command}")
}

pub fn start<E: ProcessEvents>(emitter: E, runtime: Arc<RuntimeState>, record: ProjectRecord) -> Result<(), String> {
    // 后台重启与窗口启动可并发到达，检查和登记必须处于同一次锁定中。
    let mut inner = runtime.inner.lock().map_err(|_| "无法锁定运行状态。".to_string())?;
    if inner.shutting_down {
        return Err("正在停止服务并退出，请等待操作完成。".to_string());
    }
    if inner.processes.contains_key(&record.id) {
        return Err("该项目已有活动实例，请先停止或重启。".to_string());
    }
    if !record.runnable || record.command.trim().is_empty() {
        return Err("该项目尚未配置有效启动命令。".to_string());
    }
    if !std::path::Path::new(&record.path).is_dir() {
        return Err("项目目录不存在或已不是目录。".to_string());
    }

    let project_id = record.id.clone();
    inner.logs.remove(&project_id);
    let script = launch_script(&record.command);
    let yarn_cli = runtime.yarn_cli.lock().ok().and_then(|path| path.clone());
    let mut command = Command::new("/bin/zsh");
    command.env_remove("DOCKYARD_YARN_CLI").env_remove("DOCKYARD_YARN_CLASSIC_ALLOWED");
    if let Some(path) = yarn_cli.filter(|path| path.is_file()) {
        command.env("DOCKYARD_YARN_CLI", path);
        if allows_yarn_classic(std::path::Path::new(&record.path)) {
            command.env("DOCKYARD_YARN_CLASSIC_ALLOWED", "1");
        }
    }
    let mut child = command
        .args(["-lic", &script])
        .current_dir(&record.path)
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("无法启动 zsh：{error}"))?;
    let pid = child.id();

    inner.last_commands.insert(project_id.clone(), record.command.clone());
    inner.processes.insert(project_id.clone(), ManagedProcess {
        pid,
        start_time: crate::services::process_start_time(pid),
        status: "starting".to_string(),
        port: None,
    });
    send_state(&emitter, &project_id, "starting", None, None);
    drop(inner);
    push_log(&emitter, &runtime, &project_id, record.command.replace('\n', " && "), "command");
    push_log(&emitter, &runtime, &project_id, format!("Managed process started · pid {pid}"), "muted");

    let stdout = child.stdout.take().ok_or_else(|| "无法读取标准输出。".to_string())?;
    let stderr = child.stderr.take().ok_or_else(|| "无法读取错误输出。".to_string())?;
    spawn_log_reader(emitter.clone(), runtime.clone(), project_id.clone(), stdout, "muted");
    spawn_log_reader(emitter.clone(), runtime.clone(), project_id.clone(), stderr, "error");
    spawn_exit_monitor(emitter.clone(), runtime.clone(), project_id.clone(), child);
    spawn_port_monitor(emitter, runtime, project_id, pid);
    Ok(())
}

fn spawn_log_reader<E: ProcessEvents, R: std::io::Read + Send + 'static>(
    emitter: E,
    runtime: Arc<RuntimeState>,
    project_id: String,
    reader: R,
    tone: &'static str,
) {
    thread::spawn(move || {
        for line in BufReader::new(reader).lines() {
            match line {
                Ok(text) => push_log(&emitter, &runtime, &project_id, text, tone),
                Err(error) => {
                    push_log(&emitter, &runtime, &project_id, format!("日志读取失败：{error}"), "error");
                    break;
                }
            }
        }
    });
}

fn spawn_exit_monitor<E: ProcessEvents>(emitter: E, runtime: Arc<RuntimeState>, project_id: String, mut child: Child) {
    thread::spawn(move || {
        let pid = child.id();
        let result = child.wait();
        let exit_code = result.as_ref().ok().and_then(|status| status.code());
        {
            let Ok(mut inner) = runtime.inner.lock() else { return; };
            if inner.processes.get(&project_id).map(|process| process.pid) != Some(pid) {
                return;
            }
            inner.processes.remove(&project_id);
            // 新一轮启动取得锁前，先把旧实例的最终状态排入事件队列。
            send_state(&emitter, &project_id, "stopped", None, exit_code);
        }
        match result {
            Ok(status) => push_log(&emitter, &runtime, &project_id, format!("Process exited · {status}"), if status.success() { "muted" } else { "error" }),
            Err(error) => push_log(&emitter, &runtime, &project_id, format!("等待进程结束失败：{error}"), "error"),
        }
    });
}

pub fn stop<E: ProcessEvents>(emitter: E, runtime: Arc<RuntimeState>, project_id: &str) -> Result<(), String> {
    let managed = runtime.inner.lock().map_err(|_| "无法锁定运行状态。".to_string())?
        .processes.get(project_id).cloned();
    let Some(managed) = managed else { return Ok(()); };
    let current_start = crate::services::process_start_time(managed.pid);
    if managed.start_time.is_none() || managed.start_time != current_start
        || unsafe { libc::getpgid(managed.pid as i32) } != managed.pid as i32 {
        return Err("托管进程身份已变化，未发送信号；请在本地服务页面重新扫描。".to_string());
    }
    send_signal(managed.pid, libc::SIGTERM)?;
    if let Ok(mut inner) = runtime.inner.lock() {
        if let Some(process) = inner.processes.get_mut(project_id) {
            if process.pid == managed.pid && process.start_time == managed.start_time {
                process.status = "stopping".to_string();
                process.port = None;
                send_state(&emitter, project_id, "stopping", None, None);
            }
        }
    }
    push_log(&emitter, &runtime, project_id, "SIGTERM sent to managed process group".to_string(), "muted");

    // Escalation is available only through the service controller's explicit
    // confirmation flow; stopping/restarting must never silently send SIGKILL.
    Ok(())
}

fn send_signal(pid: u32, signal: i32) -> Result<(), String> {
    let result = unsafe { libc::kill(-(pid as i32), signal) };
    if result == 0 {
        Ok(())
    } else {
        Err(format!("无法向进程组 {pid} 发送信号：{}", std::io::Error::last_os_error()))
    }
}

pub fn restart<E: ProcessEvents>(emitter: E, runtime: Arc<RuntimeState>, record: ProjectRecord) -> Result<(), String> {
    if is_active(&runtime, &record.id) {
        stop(emitter.clone(), runtime.clone(), &record.id)?;
        let deadline = Instant::now() + Duration::from_secs(7);
        while is_active(&runtime, &record.id) {
            if Instant::now() >= deadline {
                return Err("等待旧进程结束超时，未执行重启。".to_string());
            }
            thread::sleep(Duration::from_millis(100));
        }
    }
    start(emitter, runtime, record)
}

pub fn stop_all_and_wait<E: ProcessEvents>(emitter: E, runtime: Arc<RuntimeState>) -> Result<(), String> {
    let ids = {
        let mut inner = runtime.inner.lock().map_err(|_| "无法锁定运行状态。".to_string())?;
        if inner.shutting_down {
            return Err("正在停止服务并退出，请等待操作完成。".to_string());
        }
        inner.shutting_down = true;
        inner.processes.keys().cloned().collect::<Vec<_>>()
    };
    let result = (|| {
        for id in &ids {
            stop(emitter.clone(), runtime.clone(), id)?;
        }
        let deadline = Instant::now() + Duration::from_secs(7);
        while has_active_processes(&runtime) {
            if Instant::now() >= deadline {
                return Err("部分服务未能及时停止，已取消退出。".to_string());
            }
            thread::sleep(Duration::from_millis(100));
        }
        Ok(())
    })();
    if result.is_err() {
        if let Ok(mut inner) = runtime.inner.lock() {
            inner.shutting_down = false;
        }
    }
    result
}

fn update_listening_state<E: ProcessEvents>(emitter: &E, runtime: &Arc<RuntimeState>, project_id: &str, pid: u32, port: Option<u16>) -> bool {
    let Ok(mut inner) = runtime.inner.lock() else { return false; };
    let Some(process) = inner.processes.get_mut(project_id)
        .filter(|process| process.pid == pid && matches!(process.status.as_str(), "starting" | "running"))
    else { return false; };
    process.port = port;
    process.status = if port.is_some() { "running" } else { "starting" }.to_string();
    // 检查、更新和事件入队保持顺序，停止中的实例及旧探测结果均不再广播。
    send_state(emitter, project_id, &process.status, port, None);
    true
}

fn spawn_port_monitor<E: ProcessEvents>(emitter: E, runtime: Arc<RuntimeState>, project_id: String, pid: u32) {
    thread::spawn(move || {
        let mut previous = None;
        loop {
            let active = runtime.inner.lock().ok()
                .and_then(|inner| inner.processes.get(&project_id).cloned())
                .map(|process| process.pid == pid && (process.status == "running" || process.status == "starting"))
                .unwrap_or(false);
            if !active {
                break;
            }
            let port = detect_listening_port(pid);
            if port != previous {
                if !update_listening_state(&emitter, &runtime, &project_id, pid, port) {
                    break;
                }
                previous = port;
            }
            thread::sleep(Duration::from_secs(2));
        }
    });
}

fn detect_listening_port(pid: u32) -> Option<u16> {
    crate::services::listening_ports_for_tree(pid).ok()?.into_iter().min()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn runtime_fixture() -> tempfile::TempDir {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join(".nvm")).unwrap();
        std::fs::write(home.path().join(".nvm/nvm.sh"), r#"
nvm() {
    [[ "$1" == use ]] || return 2
    shift
    [[ "$1" == --silent ]] && shift
    local directory="$PWD"
    while [[ ! -f "$directory/.nvmrc" && "$directory" != / ]]; do
        directory="${directory:h}"
    done
    local version="$1"
    [[ -z "$version" ]] && version="$(<"$directory/.nvmrc")"
    [[ "$version" == default ]] && version=22
    [[ -d "$NVM_DIR/versions/node/v$version/bin" ]] || return 3
    path=("${(@)path:#$NVM_DIR/versions/node/*/bin}")
    export NVM_BIN="$NVM_DIR/versions/node/v$version/bin"
    export PATH="$NVM_BIN:$PATH"
}
"#).unwrap();
        for version in ["14", "18", "22"] {
            let bin = home.path().join(format!(".nvm/versions/node/v{version}/bin"));
            std::fs::create_dir_all(&bin).unwrap();
            for tool in ["node", "yarn"] {
                use std::os::unix::fs::PermissionsExt;
                let file = bin.join(tool);
                std::fs::write(&file, format!("#!/bin/sh\nprintf '{tool}-{version}\\n'\n")).unwrap();
                std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        home
    }

    fn run_fixture(home: &std::path::Path, directory: &std::path::Path, command: &str) -> std::process::Output {
        Command::new("/bin/zsh")
            .args(["-lic", &launch_script(command)])
            .env_clear()
            .env("HOME", home)
            .env("ZDOTDIR", home)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .current_dir(directory)
            .output().unwrap()
    }

    #[test]
    fn runtime_selects_project_nvm_version_instead_of_shell_default() {
        let home = runtime_fixture();
        std::fs::write(home.path().join(".zshrc"),
            "export NVM_DIR=\"$HOME/.nvm\"\nsource \"$NVM_DIR/nvm.sh\"\nnvm use 22\n").unwrap();
        std::fs::write(home.path().join(".nvmrc"), "14").unwrap();
        let directory = home.path().join("project/subdirectory");
        std::fs::create_dir_all(&directory).unwrap();
        let output = run_fixture(home.path(), &directory, "node; yarn");
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(String::from_utf8_lossy(&output.stdout), "node-14\nyarn-14\n");
    }

    #[test]
    fn runtime_missing_requested_node_fails_without_using_another_version() {
        let home = runtime_fixture();
        std::fs::write(home.path().join(".nvmrc"), "99").unwrap();
        std::fs::write(home.path().join(".zshrc"),
            "export NVM_DIR=\"$HOME/.nvm\"\nsource \"$NVM_DIR/nvm.sh\"\nnvm use 22\n").unwrap();
        let output = run_fixture(home.path(), home.path(), "yarn; printf command-ran");
        assert_eq!(output.status.code(), Some(127));
        assert!(output.stdout.is_empty());
        assert!(String::from_utf8_lossy(&output.stderr).contains("requested by the project's .nvmrc"));
    }

    #[test]
    fn runtime_loads_nvm_without_shell_config_and_honors_explicit_selection() {
        let home = runtime_fixture();
        std::fs::write(home.path().join(".nvmrc"), "99").unwrap();
        let output = run_fixture(home.path(), home.path(), "nvm use 18\nnode\nyarn");
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(String::from_utf8_lossy(&output.stdout), "node-18\nyarn-18\n");
    }

    #[test]
    fn runtime_preserves_shell_selection_and_appends_common_manager_paths() {
        let home = runtime_fixture();
        std::fs::write(home.path().join(".zshrc"),
            "export NVM_DIR=\"$HOME/.nvm\"\nsource \"$NVM_DIR/nvm.sh\"\nnvm use 18\n").unwrap();
        let bin = home.path().join("Library/pnpm");
        std::fs::create_dir_all(&bin).unwrap();
        use std::os::unix::fs::PermissionsExt;
        let pnpm = bin.join("pnpm");
        std::fs::write(&pnpm, "#!/bin/sh\nprintf 'common-pnpm\\n'\n").unwrap();
        std::fs::set_permissions(&pnpm, std::fs::Permissions::from_mode(0o755)).unwrap();
        let output = run_fixture(home.path(), home.path(), "node; yarn; pnpm");
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(String::from_utf8_lossy(&output.stdout), "node-18\nyarn-18\ncommon-pnpm\n");
    }

    fn missing_yarn_fixture(corepack: Option<&str>) -> tempfile::TempDir {
        use std::os::unix::fs::PermissionsExt;
        let home = runtime_fixture();
        let bin = home.path().join(".nvm/versions/node/v20/bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(home.path().join(".nvmrc"), "20").unwrap();
        let node = bin.join("node");
        std::fs::write(&node, "#!/bin/sh\nprintf 'node-20\\n'\n").unwrap();
        std::fs::set_permissions(&node, std::fs::Permissions::from_mode(0o755)).unwrap();
        if let Some(script) = corepack {
            let file = bin.join("corepack");
            std::fs::write(&file, script).unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        home
    }

    #[test]
    fn runtime_bundled_yarn_uses_active_node_and_preserves_arguments() {
        let home = missing_yarn_fixture(None);
        let node = home.path().join(".nvm/versions/node/v20/bin/node");
        std::fs::write(&node, "#!/bin/sh\n[ \"$1\" = \"$DOCKYARD_YARN_CLI\" ] || exit 90\nshift\nprintf 'bundled-node-20:%s\\n' \"$@\"\n").unwrap();
        let cli = home.path().join("yarn cli.js");
        std::fs::write(&cli, "// isolated bundled CLI fixture").unwrap();
        let output = Command::new("/bin/zsh")
            .args(["-lic", &launch_script("yarn dev 'argument with spaces'")])
            .env_clear().env("HOME", home.path()).env("ZDOTDIR", home.path())
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("DOCKYARD_YARN_CLI", &cli).env("DOCKYARD_YARN_CLASSIC_ALLOWED", "1")
            .current_dir(home.path()).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(String::from_utf8_lossy(&output.stdout), "bundled-node-20:dev\nbundled-node-20:argument with spaces\n");
        let output = Command::new("/bin/zsh")
            .args(["-lic", &launch_script("yarn dev")])
            .env_clear().env("HOME", home.path()).env("ZDOTDIR", home.path())
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("DOCKYARD_YARN_CLI", &cli).env("DOCKYARD_YARN_CLASSIC_ALLOWED", "0")
            .current_dir(home.path()).output().unwrap();
        assert_eq!(output.status.code(), Some(127));
        assert!(output.stdout.is_empty());
    }

    #[test]
    fn runtime_bundled_yarn_respects_manifest_manager() {
        let directory = tempfile::tempdir().unwrap();
        for (manifest, allowed) in [
            (r#"{}"#, true),
            (r#"{"packageManager":"yarn@1.22.22+sha512.hash"}"#, true),
            (r#"{"packageManager":"yarn@4.0.0"}"#, false),
            (r#"{"packageManager":"yarn@10.0.0"}"#, false),
            (r#"{"packageManager":"pnpm@10.0.0"}"#, false),
        ] {
            std::fs::write(directory.path().join("package.json"), manifest).unwrap();
            assert_eq!(allows_yarn_classic(directory.path()), allowed, "{manifest}");
        }
    }

    #[test]
    fn runtime_missing_yarn_uses_only_active_node_corepack_offline() {
        let home = missing_yarn_fixture(Some(r#"#!/bin/sh
[ "$COREPACK_ENABLE_NETWORK" = 0 ] && [ "$COREPACK_ENABLE_AUTO_PIN" = 0 ] && [ "$COREPACK_DEFAULT_TO_LATEST" = 0 ] && [ "$COREPACK_ENABLE_PROJECT_SPEC" = 1 ] || exit 90
[ "$1" = yarn ] || exit 91
[ "$2" = --version ] && exit 0
node
printf 'corepack-yarn-%s\n' "$2"
"#));
        let output = run_fixture(home.path(), home.path(), "yarn dev");
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(String::from_utf8_lossy(&output.stdout), "node-20\ncorepack-yarn-dev\n");
    }

    #[test]
    fn runtime_missing_yarn_diagnoses_missing_offline_cache_without_running_command() {
        let home = missing_yarn_fixture(Some("#!/bin/sh\nexit 1\n"));
        let output = run_fixture(home.path(), home.path(), "yarn dev; printf command-ran");
        assert_eq!(output.status.code(), Some(127));
        assert!(output.stdout.is_empty());
        assert!(String::from_utf8_lossy(&output.stderr).contains("offline cache"));
    }

    #[test]
    fn runtime_missing_yarn_never_searches_other_node_installations() {
        let home = missing_yarn_fixture(None);
        let output = run_fixture(home.path(), home.path(), "yarn dev");
        assert_eq!(output.status.code(), Some(127));
        assert!(output.stdout.is_empty());
        assert!(String::from_utf8_lossy(&output.stderr).contains("no Corepack exists beside it"));
    }

    #[test]
    fn runtime_missing_yarn_fallback_resolves_after_explicit_nvm_use() {
        let home = missing_yarn_fixture(None);
        std::fs::write(home.path().join(".zshrc"),
            "export NVM_DIR=\"$HOME/.nvm\"\nsource \"$NVM_DIR/nvm.sh\"\nnvm use 18\n").unwrap();
        let missing = run_fixture(home.path(), home.path(), "nvm use 20\nyarn dev");
        assert_eq!(missing.status.code(), Some(127));
        assert!(String::from_utf8_lossy(&missing.stderr).contains("no Corepack exists beside it"));
        let output = run_fixture(home.path(), home.path(), "nvm use 20\nnvm use 18\nyarn dev");
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(String::from_utf8_lossy(&output.stdout), "yarn-18\n");
    }

    #[derive(Clone, Default)]
    struct TestEvents {
        logs: Arc<Mutex<Vec<ProcessLogEvent>>>,
        states: Arc<Mutex<Vec<ProcessStateEvent>>>,
        runtime_for_state: Option<Arc<RuntimeState>>,
    }

    impl ProcessEvents for TestEvents {
        fn send_log(&self, event: ProcessLogEvent) {
            self.logs.lock().unwrap().push(event);
        }
        fn send_state(&self, event: ProcessStateEvent) {
            if let Some(runtime) = &self.runtime_for_state {
                assert!(runtime.inner.try_lock().is_err(), "state events must be queued while the runtime update is locked");
            }
            self.states.lock().unwrap().push(event);
        }
    }

    #[test]
    fn listening_result_rejects_old_or_stopping_instances() {
        let runtime = Arc::new(RuntimeState::default());
        let events = TestEvents { runtime_for_state: Some(runtime.clone()), ..TestEvents::default() };
        runtime.inner.lock().unwrap().processes.insert("project".into(), ManagedProcess {
            pid: 200,
            start_time: Some("test-identity".into()),
            status: "starting".into(),
            port: None,
        });
        assert!(!update_listening_state(&events, &runtime, "project", 100, Some(3000)));
        assert!(!update_listening_state(&events, &runtime, "missing", 200, Some(3000)));
        assert_eq!(snapshot(&runtime, "project"), ("starting".into(), None));
        assert!(events.states.lock().unwrap().is_empty());
        assert!(update_listening_state(&events, &runtime, "project", 200, Some(4000)));
        assert_eq!(snapshot(&runtime, "project"), ("running".into(), Some(4000)));
        runtime.inner.lock().unwrap().processes.get_mut("project").unwrap().status = "stopping".into();
        assert!(!update_listening_state(&events, &runtime, "project", 200, None));
        assert_eq!(snapshot(&runtime, "project"), ("stopping".into(), Some(4000)));
        let states = events.states.lock().unwrap();
        assert_eq!(states.len(), 1);
        assert_eq!(states[0].status, "running");
        assert_eq!(states[0].port, Some(4000));
    }

    #[test]
    fn shutdown_failure_reopens_the_start_gate() {
        let runtime = Arc::new(RuntimeState::default());
        runtime.inner.lock().unwrap().processes.insert("unverifiable".into(), ManagedProcess {
            pid: u32::MAX,
            start_time: None,
            status: "running".into(),
            port: None,
        });
        assert!(stop_all_and_wait(TestEvents::default(), runtime.clone()).is_err());
        assert!(!runtime.inner.lock().unwrap().shutting_down);
        runtime.inner.lock().unwrap().processes.clear();
        stop_all_and_wait(TestEvents::default(), runtime.clone()).unwrap();
        assert!(runtime.inner.lock().unwrap().shutting_down);
    }

    #[test]
    fn managed_process_streams_logs_and_stops_process_group() {
        let directory = tempfile::tempdir().unwrap();
        let record = ProjectRecord {
            id: "process-test".to_string(),
            name: "Process Test".to_string(),
            path: directory.path().to_string_lossy().to_string(),
            kind: "Web".to_string(),
            command: "printf 'dockyard-ready\\n'\nsleep 30".to_string(),
            package_manager: "npm".to_string(),
            runnable: true,
            manual: true,
            issue: None,
            updated: String::new(),
        };
        let runtime = Arc::new(RuntimeState::default());
        let events = TestEvents { runtime_for_state: Some(runtime.clone()), ..TestEvents::default() };
        start(events.clone(), runtime.clone(), record).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !events.logs.lock().unwrap().iter().any(|line| line.text.contains("dockyard-ready")) {
            assert!(Instant::now() < deadline, "timed out waiting for process output");
            thread::sleep(Duration::from_millis(50));
        }
        stop(events.clone(), runtime.clone(), "process-test").unwrap();
        let deadline = Instant::now() + Duration::from_secs(7);
        while is_active(&runtime, "process-test") {
            assert!(Instant::now() < deadline, "process did not stop");
            thread::sleep(Duration::from_millis(50));
        }
        assert!(logs_for(&runtime, "process-test").iter().any(|line| line.text.contains("dockyard-ready")));
        let states = events.states.lock().unwrap();
        assert_eq!(states.first().unwrap().status, "starting");
        assert_eq!(states.last().unwrap().status, "stopped");
    }
}
