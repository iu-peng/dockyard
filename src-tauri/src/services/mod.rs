//! macOS local TCP service discovery and identity-checked control.
//!
//! Integration: keep one `Mutex<ServiceManager>` in application state and call these synchronous
//! methods from `spawn_blocking`. Managed roots are `(pid, process_start_time_at_launch)`, never
//! project IDs. All stop authorization comes from the manager's last successful scan.
mod parse;
mod system;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use system::{NativeIdentity, COMMAND_TIMEOUT};

const SCAN_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_SERVICES: usize = 256;
const MAX_ANCESTORS: usize = 32;
const SNAPSHOT_LIFETIME: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    pub address: String,
    pub port: u16,
    pub family: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessIdentity {
    pub pid: u32,
    pub start_time: String,
    pub command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub id: String,
    pub pid: u32,
    pub ppid: u32,
    pub uid: u32,
    pub start_time: String,
    pub name: String,
    pub directory: Option<String>,
    pub command: String,
    pub runtime: String,
    pub executable: String,
    pub source: String,
    pub status: String,
    pub endpoints: Vec<Endpoint>,
    pub ancestors: Vec<ProcessIdentity>,
    pub tree_root: Option<ProcessIdentity>,
    pub can_stop: bool,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub services: Vec<Service>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopRequest {
    pub id: String,
    pub scope: String,
    pub force: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopResult {
    pub message: String,
    pub requires_force: bool,
    pub service_id: String,
}

#[derive(Clone, Debug)]
struct Process {
    identity: NativeIdentity,
    command: String,
}
impl Process {
    fn public(&self) -> ProcessIdentity {
        ProcessIdentity { pid: self.identity.pid, start_time: self.identity.start.clone(), command: self.command.clone() }
    }
    fn controllable(&self) -> bool {
        self.identity.uid == unsafe { libc::geteuid() }
            && self.identity.pid != std::process::id()
            && system::classification(&self.identity.executable, &self.command, self.identity.uid).is_some()
            && !system::excluded_executable(&self.identity.executable, &self.command)
            && !system::protected(&self.command)
    }
}

#[derive(Clone)]
struct Snapshot {
    service: Service,
    listener: Process,
    tree: Vec<Process>,
    scanned_at: Instant,
}

struct PackageEntry {
    expires: Instant,
    project: Option<(String, String)>,
}

struct ProbeEntry {
    expires: Instant,
    url: Option<String>,
}

#[derive(Default)]
pub struct ServiceManager {
    snapshots: HashMap<String, Snapshot>,
    pending_stops: HashMap<String, Snapshot>,
    // Explicitly stopped listeners can leave their already captured project launchers alive.
    // Keep these identities until they exit; never discover arbitrary portless scripts here.
    retained_trees: HashMap<String, Snapshot>,
    packages: HashMap<PathBuf, PackageEntry>,
    probes: HashMap<(u32, String, String, u16, String), ProbeEntry>,
    recent_stops: Vec<(Instant, Service)>,
}

/// High precision native macOS creation identity, suitable for recording managed roots at launch.
/// None means identity could not be verified: do not substitute a PID-only origin claim.
pub fn process_start_time(pid: u32) -> Option<String> {
    system::native(pid).map(|identity| identity.start)
}

impl ServiceManager {
    pub fn scan(&mut self, managed_roots: &[(u32, String)]) -> Result<ScanResult, String> {
        if !cfg!(target_os = "macos") { return Err("Service discovery requires macOS libproc and lsof".into()); }
        let deadline = Instant::now() + SCAN_TIMEOUT;
        if system::native(std::process::id()).is_none() {
            return Err("macOS native process identity is unavailable; check sandbox/libproc permissions".into());
        }
        let ps_output = system::run("/bin/ps", &["-axo", "pid=,ppid=,uid=,args="], command_deadline(deadline))?;
        system::checked(&ps_output, "ps")?;
        let ps = parse::ps(&ps_output.stdout)?;
        let mut processes = HashMap::new();
        let mut warnings = Vec::new();
        // Native executable identity, rather than the mutable ps title, decides runtime membership.
        for row in ps.values() {
            ensure_time(deadline)?;
            if let Some(identity) = system::native(row.pid) {
                if identity.uid == row.uid && identity.ppid == row.ppid {
                    processes.insert(row.pid, Process { identity, command: row.command.clone() });
                }
            }
        }
        let output = system::run("/usr/sbin/lsof", &["-nP", "-iTCP", "-sTCP:LISTEN", "-F0pcuRftnT"], command_deadline(deadline))?;
        // lsof uses exit 1 for no matching files. Only an entirely empty, diagnostic-free result
        // qualifies; denied scans and malformed output must never turn into an empty success.
        if !(output.code == Some(1) && output.stdout.is_empty() && output.stderr.is_empty()) {
            system::checked(&output, "lsof")?;
        }
        let listeners = parse::lsof(&output.stdout)?;
        let mut grouped: HashMap<u32, Vec<Endpoint>> = HashMap::new();
        for listener in listeners {
            let Some(process) = processes.get(&listener.pid) else {
                warnings.push(format!("PID {} identity was unavailable or changed during scan; omitted", listener.pid));
                continue;
            };
            if process.identity.uid != listener.uid { continue; }
            if system::classification(&process.identity.executable, &process.command, process.identity.uid).is_none() { continue; }
            grouped.entry(listener.pid).or_default().push(listener.endpoint);
        }
        if grouped.len() > MAX_SERVICES { return Err("Local TCP service count exceeds 256; scan was not committed".into()); }
        let directories = if grouped.is_empty() { HashMap::new() } else {
            let mut pids = grouped.keys().copied().collect::<Vec<_>>();
            pids.sort_unstable();
            let pids = pids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
            let cwd = system::run("/usr/sbin/lsof", &["-nP", "-a", "-p", &pids, "-d", "cwd", "-F0pfn"], command_deadline(deadline))?;
            if cwd.code == Some(0) {
                system::checked(&cwd, "lsof cwd")?;
                parse::directories(&cwd.stdout)
            } else {
                // Loss of cwd affects resolution, not TCP discovery. Preserve the explicit warning.
                warnings.push(format!("Working directories unavailable (macOS sandbox/process permissions): {}", cwd.stderr));
                HashMap::new()
            }
        };
        let mut snapshots = HashMap::new();
        let mut services = Vec::new();
        let probe_deadline = (Instant::now() + Duration::from_millis(800)).min(deadline);
        self.probes.retain(|_, probe| probe.expires > Instant::now());
        self.recent_stops.retain(|(when, _)| when.elapsed() < Duration::from_secs(15));
        let mut grouped = grouped.into_iter().collect::<Vec<_>>();
        grouped.sort_by_key(|(pid, _)| *pid);
        for (pid, mut endpoints) in grouped {
            ensure_time(deadline)?;
            let process = &processes[&pid];
            // A listener can exit/reuse its PID while lsof and ps are running. Never attach old ports
            // to the new process: check the complete native identity before committing this row.
            if system::native(pid).as_ref() != Some(&process.identity) {
                warnings.push(format!("PID {pid} changed during scan; omitted"));
                continue;
            }
            endpoints.sort_by(|a, b| (&a.family, &a.address, a.port).cmp(&(&b.family, &b.address, b.port)));
            endpoints.dedup_by(|a, b| a.family == b.family && a.address == b.address && a.port == b.port);
            let runtime = system::classification(&process.identity.executable, &process.command, process.identity.uid)
                .ok_or("Service classification changed during scan")?;
            for endpoint in &mut endpoints {
                // Never send an HTTP request into a database, SSH, or Docker control protocol.
                if !system::http_capable(runtime) { continue; }
                let probe_address = if endpoint.address == "*" && endpoint.family == "IPv6" { "::" } else { &endpoint.address };
                let key = (pid, process.identity.start.clone(), endpoint.address.clone(), endpoint.port, endpoint.family.clone());
                if let Some(probe) = self.probes.get(&key) { endpoint.url = probe.url.clone(); }
                else if Instant::now() < probe_deadline {
                    endpoint.url = system::http_url(probe_address, endpoint.port, &endpoint.family, probe_deadline);
                    if self.probes.len() >= 1024 { self.probes.clear(); }
                    self.probes.insert(key, ProbeEntry { expires: Instant::now() + Duration::from_secs(5), url: endpoint.url.clone() });
                }
            }
            let ancestors = ancestry(pid, &processes);
            let managed = std::iter::once(process).chain(ancestors.iter().copied())
                .any(|p| managed_roots.iter().any(|(root, start)| *root == p.identity.pid && *start == p.identity.start));
            let tree = stop_tree(process, &ancestors, &processes);
            let root = tree.first().map(Process::public);
            let cwd = directories.get(&pid).cloned();
            let project = if system::js_runtime(&process.identity.executable, &process.command) {
                cwd.as_deref().and_then(|dir| self.project(Path::new(dir)))
            } else { None };
            let (name, directory) = match project {
                Some((name, root)) => (name, Some(root)),
                None if system::js_runtime(&process.identity.executable, &process.command) => ("未知项目".into(), cwd),
                None => (tool_name(&process.identity.executable), cwd),
            };
            let can_stop = process.controllable();
            let warning = if !can_stop { Some("Process is owned by another user or is protected; stopping is disabled".into()) }
                else if directory.is_none() { Some("Working directory is unavailable; project identity is unknown".into()) }
                else if name == "未知项目" { Some("No project package.json name could be resolved".into()) }
                else { None };
            let mut service = Service {
                id: format!("tcp:{pid}:{}", process.identity.start), pid, ppid: process.identity.ppid,
                uid: process.identity.uid, start_time: process.identity.start.clone(), name, directory,
                command: process.command.clone(), runtime: runtime.into(), executable: process.identity.executable.clone(),
                source: if managed { "app" } else { "external" }.into(), status: "running".into(), endpoints,
                ancestors: ancestors.iter().map(|p| p.public()).collect(), tree_root: root,
                can_stop, warning,
            };
            if self.recent_stops.iter().any(|(_, old)| is_replacement(old, &service)) {
                let restart = "A new process identity is listening on a recently stopped endpoint; a supervisor may have restarted it";
                service.warning = Some(match service.warning { Some(warning) => format!("{warning}. {restart}"), None => restart.into() });
                warnings.push(format!("PID {pid}: {restart}"));
            }
            snapshots.insert(service.id.clone(), Snapshot { service: service.clone(), listener: process.clone(), tree, scanned_at: Instant::now() });
            services.push(service);
        }
        self.retained_trees.retain(|_, snapshot| snapshot.tree.iter()
            .any(|process| is_project_launcher(process) && still_same(process)));
        for (id, original) in &self.retained_trees {
            ensure_time(deadline)?;
            if snapshots.contains_key(id) { continue; }
            let live = original.tree.iter().filter(|process| still_same(process)).collect::<Vec<_>>();
            let Some(launcher) = live.iter().copied().find(|process| is_project_launcher(process)) else { continue; };
            // A replacement listener already exposes this tree. Do not duplicate the project as
            // a portless row, but keep its original captured authorization for later scans.
            if snapshots.values().any(|snapshot| snapshot.tree.iter().any(|target| {
                live.iter().any(|captured| captured.identity.pid == target.identity.pid
                    && captured.identity.start == target.identity.start)
            })) { continue; }
            if snapshots.len() >= MAX_SERVICES { return Err("Listener and retained launcher count exceeds 256; scan was not committed".into()); }
            let current = processes.get(&launcher.identity.pid)
                .filter(|process| process.identity.start == launcher.identity.start).unwrap_or(launcher);
            let mut residual = original.clone();
            residual.scanned_at = Instant::now();
            residual.service.pid = current.identity.pid;
            residual.service.ppid = current.identity.ppid;
            residual.service.uid = current.identity.uid;
            residual.service.start_time = current.identity.start.clone();
            residual.service.command = current.command.clone();
            residual.service.executable = current.identity.executable.clone();
            if let Some(runtime) = system::runtime(&current.identity.executable, &current.command) {
                residual.service.runtime = runtime.into();
            }
            residual.service.status = "launcher-only".into();
            residual.service.endpoints.clear();
            residual.service.tree_root = Some(current.public());
            residual.service.ancestors = ancestry(current.identity.pid, &processes).iter()
                .map(|process| process.public()).collect();
            residual.service.can_stop = launcher.controllable();
            residual.service.warning = Some("监听已停止，启动器仍在运行".into());
            services.push(residual.service.clone());
            snapshots.insert(id.clone(), residual);
        }
        ensure_time(deadline)?;
        services.sort_by(|a, b| a.pid.cmp(&b.pid));
        warnings.sort();
        warnings.dedup();
        warnings.truncate(64);
        // Commit atomically. Failure leaves the previous authorization snapshot intact (subject to TTL).
        self.snapshots = snapshots;
        self.pending_stops.retain(|_, snapshot| snapshot.scanned_at.elapsed() <= SNAPSHOT_LIFETIME);
        Ok(ScanResult { services, warnings })
    }

    fn project(&mut self, cwd: &Path) -> Option<(String, String)> {
        let now = Instant::now();
        self.packages.retain(|_, entry| entry.expires > now);
        if let Some(entry) = self.packages.get(cwd) { return entry.project.clone(); }
        if self.packages.len() >= 256 { self.packages.clear(); }
        let project = find_project(cwd);
        self.packages.insert(cwd.to_path_buf(), PackageEntry { expires: now + Duration::from_secs(5), project: project.clone() });
        project
    }

    pub fn stop(&mut self, request: StopRequest, managed_roots: &[(u32, String)]) -> Result<StopResult, String> {
        if request.scope != "listener" && request.scope != "tree" { return Err("Stop scope must be listener or tree".into()); }
        let snapshot = self.pending_stops.get(&request.id).or_else(|| self.snapshots.get(&request.id)).cloned()
            .ok_or("Service is not in the last successful server scan; refresh before stopping")?;
        if snapshot.scanned_at.elapsed() > SNAPSHOT_LIFETIME { return Err("Service snapshot expired; refresh before stopping".into()); }
        if !snapshot.service.can_stop { return Err("This service cannot be stopped by the current user".into()); }
        if request.scope == "listener" {
            if system::native(snapshot.listener.identity.pid).is_some() {
                validate(&snapshot.listener)?;
            } else {
                return Ok(StopResult {
                    message: "监听进程已退出或身份已不可读取；若启动器仍在运行，请选择停止进程树。".into(),
                    requires_force: false, service_id: request.id,
                });
            }
        }
        let targets = if request.scope == "tree" { snapshot.tree.clone() } else { vec![snapshot.listener.clone()] };
        if targets.is_empty() { return Err("No safe process tree boundary is available".into()); }
        // Preflight every target first. Still repeat verification immediately before each signal.
        for target in &targets {
            if system::native(target.identity.pid).is_some() { validate(target)?; }
        }
        if !request.force {
            if self.pending_stops.len() >= MAX_SERVICES { self.pending_stops.retain(|_, entry| entry.scanned_at.elapsed() <= SNAPSHOT_LIFETIME); }
            if self.pending_stops.len() >= MAX_SERVICES { return Err("Too many pending stop confirmations; refresh after snapshots expire".into()); }
            self.pending_stops.insert(request.id.clone(), snapshot.clone());
        }
        if snapshot.tree.iter().any(|process| process.identity.pid != snapshot.listener.identity.pid
            && is_project_launcher(process) && still_same(process)) {
            if self.retained_trees.len() >= MAX_SERVICES && !self.retained_trees.contains_key(&request.id) {
                return Err("Too many retained project launchers; stop an existing captured project tree first".into());
            }
            self.retained_trees.entry(request.id.clone()).or_insert_with(|| snapshot.clone());
        }
        let signal = if request.force { libc::SIGKILL } else { libc::SIGTERM };
        let mut signaled = 0;
        for target in &targets {
            // A previously signaled ancestor may already have caused this child to exit.
            if system::native(target.identity.pid).is_none() { continue; }
            validate(target)?;
            if unsafe { libc::kill(target.identity.pid as i32, signal) } != 0 {
                let error = std::io::Error::last_os_error();
                if error.raw_os_error() != Some(libc::ESRCH) {
                    return Err(format!("Cannot signal PID {}: {error}. Check macOS sandbox/process permissions", target.identity.pid));
                }
            } else { signaled += 1; }
        }
        let wait_deadline = Instant::now() + Duration::from_millis(if request.force { 800 } else { 1500 });
        while Instant::now() < wait_deadline {
            if !targets.iter().any(still_same) { break; }
            std::thread::sleep(Duration::from_millis(40));
        }
        let survivors = targets.iter().any(still_same);
        // Do not let scan failures masquerade as successful stop verification.
        if self.recent_stops.len() >= 64 { self.recent_stops.remove(0); }
        self.recent_stops.push((Instant::now(), snapshot.service.clone()));
        // Allow a short bounded window for a supervisor's immediate replacement to reach LISTEN.
        std::thread::sleep(Duration::from_millis(220));
        let after = self.scan(managed_roots).map_err(|error| format!("Sent signal to {signaled} process(es), but could not verify listeners: {error}"))?;
        let original_alive = after.services.iter().any(|service| service.id == request.id && service.status == "running");
        let launcher_remains = after.services.iter().any(|service| service.id == request.id && service.status == "launcher-only");
        let replacement = after.services.iter().find(|service| is_replacement(&snapshot.service, service));
        let message = if let Some(service) = replacement {
            format!("Original identity was signaled; PID {} now listens on the same endpoint. A supervisor may have restarted it. Refresh and review this new identity before stopping it.", service.pid)
        } else if original_alive || survivors {
            if request.force { "The same process identity remains after SIGKILL; refresh and check process permissions".into() }
            else { "The same process identity remains after SIGTERM. Explicit force confirmation is required for SIGKILL.".into() }
        } else if launcher_remains {
            "监听已停止，启动器仍在运行；如需结束项目，请选择停止进程树。".into()
        } else { format!("Stopped service; verified its listening identity is gone ({signaled} process(es) signaled).") };
        // Preserve surviving original authorization if a post-TERM scan no longer has a listener,
        // so explicit force can finish a captured tree. Never authorize newly spawned descendants.
        if survivors && !self.snapshots.contains_key(&request.id) { self.snapshots.insert(request.id.clone(), snapshot); }
        if !survivors { self.pending_stops.remove(&request.id); }
        Ok(StopResult { message, requires_force: !request.force && (survivors || original_alive), service_id: request.id })
    }
}

fn is_replacement(old: &Service, new: &Service) -> bool {
    old.id != new.id && old.runtime == new.runtime && old.directory == new.directory
        && new.endpoints.iter().any(|endpoint| old.endpoints.iter()
            .any(|previous| previous.address == endpoint.address && previous.family == endpoint.family && previous.port == endpoint.port))
}

fn command_deadline(scan_deadline: Instant) -> Instant { (Instant::now() + COMMAND_TIMEOUT).min(scan_deadline) }
fn ensure_time(deadline: Instant) -> Result<(), String> {
    if Instant::now() >= deadline { Err("Service scan timed out; previous services were retained".into()) } else { Ok(()) }
}

fn ancestry<'a>(pid: u32, processes: &'a HashMap<u32, Process>) -> Vec<&'a Process> {
    let mut result = Vec::new();
    let mut seen = HashSet::new();
    seen.insert(pid);
    let mut parent = processes.get(&pid).map(|p| p.identity.ppid).unwrap_or(0);
    while parent > 1 && result.len() < MAX_ANCESTORS && seen.insert(parent) {
        let Some(process) = processes.get(&parent) else { break; };
        result.push(process);
        parent = process.identity.ppid;
    }
    result
}

fn stop_tree(listener: &Process, ancestors: &[&Process], processes: &HashMap<u32, Process>) -> Vec<Process> {
    if !listener.controllable() { return Vec::new(); }
    // Expanding discovery must not expand package-launcher termination authority.
    // Python/Java/databases/custom binaries (including Deno) own only this listener.
    if !system::js_runtime(&listener.identity.executable, &listener.command) { return vec![listener.clone()]; }
    let mut root = listener;
    // Stop at the first non-runtime ancestor. Never walk through a shell/editor/terminal to find
    // a larger tree. PM2 and other protected processes form a hard boundary even if Node-backed.
    let mut index = 0;
    while let Some(parent) = ancestors.get(index) {
        if parent.controllable() && is_project_launcher(parent) && parent.identity.uid == listener.identity.uid {
            root = parent;
            index += 1;
        } else if is_shell_bridge(parent) && ancestors.get(index + 1)
            .map(|runner| runner.controllable() && is_package_runner(runner)
                && runner.identity.uid == listener.identity.uid && parent.identity.uid == listener.identity.uid).unwrap_or(false) {
            // A package runner's /bin/sh -c command is traversed but never signaled.
            root = ancestors[index + 1];
            index += 2;
        } else { break; }
    }
    let mut result = vec![root.clone()];
    let mut included = HashSet::from([root.identity.pid]);
    loop {
        // Traverse only the single noninteractive command shell owned by a known package runner.
        let bridges = processes.values().filter(|process| !included.contains(&process.identity.pid)
            && included.contains(&process.identity.ppid) && is_shell_bridge(process)
            && process.identity.uid == listener.identity.uid
            && processes.get(&process.identity.ppid).map(is_package_runner).unwrap_or(false))
            .map(|process| process.identity.pid).collect::<Vec<_>>();
        for pid in bridges { included.insert(pid); }
        let mut children = processes.values().filter(|process| !included.contains(&process.identity.pid)
            && included.contains(&process.identity.ppid) && process.controllable()
            && system::js_runtime(&process.identity.executable, &process.command)
            && process.identity.uid == listener.identity.uid).cloned().collect::<Vec<_>>();
        children.sort_by_key(|process| process.identity.pid);
        if children.is_empty() { break; }
        for child in children {
            if result.len() >= 256 { return vec![listener.clone()]; }
            included.insert(child.identity.pid);
            result.push(child);
        }
    }
    result
}

fn launcher_script(process: &Process) -> Option<&str> {
    let mut words = process.command.split_whitespace();
    let first = words.next()?;
    if matches!(Path::new(first).file_name().and_then(|name| name.to_str()), Some("node" | "nodejs" | "bun")) {
        words.next()
    } else { Some(first) }
}

fn is_package_runner(process: &Process) -> bool {
    if !system::js_runtime(&process.identity.executable, &process.command) { return false; }
    // npm can replace argv with just "npm   "; ps trims it to "npm". Exact tokens
    // handle that title without treating an arbitrary Node agent as a project launcher.
    let mut words = process.command.split_whitespace();
    match words.next() {
        Some("npm" | "pnpm" | "yarn") => return true,
        Some("bun") if words.next() == Some("run") => return true,
        _ => {}
    }
    launcher_script(process).map(|script| ["/npm-cli.js", "/pnpm.cjs", "/yarn.js", "/yarn.cjs"]
        .iter().any(|suffix| script.ends_with(suffix) || script == suffix.trim_start_matches('/'))).unwrap_or(false)
}

fn is_project_launcher(process: &Process) -> bool {
    if !system::js_runtime(&process.identity.executable, &process.command) { return false; }
    is_package_runner(process) || launcher_script(process).map(|script| {
        ["/node_modules/nodemon/bin/nodemon.js", "/node_modules/next/dist/bin/next",
         "/node_modules/vite/bin/vite.js", "/node_modules/tsx/dist/cli.mjs",
         "/node_modules/.bin/backpack", "/node_modules/backpack/bin/backpack",
         "/node_modules/backpack-core/bin/dev"].iter().any(|suffix| script.ends_with(suffix) || script == suffix.trim_start_matches('/'))
    }).unwrap_or(false)
}

fn is_shell_bridge(process: &Process) -> bool {
    let shell = Path::new(&process.identity.executable).file_name().and_then(|name| name.to_str());
    if !matches!(shell, Some("sh" | "bash" | "zsh")) || system::protected(&process.command) { return false; }
    let mut words = process.command.split_whitespace();
    words.next();
    // Exact -c only: never accept -ic, -lc, interactive/login shells or terminal wrappers.
    words.next() == Some("-c") && words.next().is_some()
}

fn still_same(process: &Process) -> bool {
    system::native(process.identity.pid).map(|current| current.start == process.identity.start
        && current.uid == process.identity.uid && current.executable == process.identity.executable).unwrap_or(false)
}

fn validate(process: &Process) -> Result<(), String> {
    if !process.controllable() { return Err("Refusing to signal a protected or foreign process".into()); }
    let current = system::native(process.identity.pid)
        .ok_or("Process exited or native identity is unavailable; refresh before stopping")?;
    // Parent may change after supervisor exit; creation identity, owner, and executable must not.
    if current.start != process.identity.start || current.uid != process.identity.uid
        || current.executable != process.identity.executable {
        return Err("Process identity changed; refusing to signal a reused PID or changed executable".into());
    }
    Ok(())
}

fn tool_name(executable: &str) -> String {
    Path::new(executable).file_name().and_then(|name| name.to_str())
        .filter(|name| !name.is_empty()).unwrap_or("未知程序").to_string()
}

fn find_project(cwd: &Path) -> Option<(String, String)> {
    use std::io::Read;
    let mut directory = cwd.to_path_buf();
    // Installed dependency/cache packages are runtime implementation details, not the project.
    let components = cwd.components().collect::<Vec<_>>();
    if let Some(index) = components.iter().position(|component| matches!(component.as_os_str().to_str(), Some("node_modules" | ".npm" | ".cache" | ".bun"))) {
        directory = components[..index].iter().collect();
    }
    for _ in 0..16 {
        let manifest = directory.join("package.json");
        if !std::fs::metadata(&manifest).map(|metadata| metadata.is_file() && metadata.len() <= 1024 * 1024).unwrap_or(false) {
            if !directory.pop() { break; }
            continue;
        }
        use std::os::unix::fs::OpenOptionsExt;
        if let Ok(file) = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NONBLOCK).open(manifest) {
            let mut data = Vec::new();
            file.take(1024 * 1024 + 1).read_to_end(&mut data).ok()?;
            if data.len() > 1024 * 1024 { return None; }
            let value: serde_json::Value = serde_json::from_slice(&data).ok()?;
            return value.get("name").and_then(|name| name.as_str())
                .map(str::trim).filter(|name| !name.is_empty() && name.len() <= 256)
                .map(|name| (name.to_string(), directory.to_string_lossy().to_string()));
        }
        if !directory.pop() { break; }
    }
    None
}

/// Compatibility helper for the existing managed-project port monitor. It has the same bounded
/// system scans, captures a real root identity, and never invokes recursive/unbounded pgrep.
pub fn listening_ports_for_tree(pid: u32) -> Result<Vec<u16>, String> {
    let identity = system::native(pid).ok_or("Managed root identity is unavailable")?;
    let deadline = Instant::now() + Duration::from_secs(4);
    let ps = system::run("/bin/ps", &["-axo", "pid=,ppid=,uid=,args="], command_deadline(deadline))?;
    system::checked(&ps, "ps")?;
    let processes = parse::ps(&ps.stdout)?;
    let mut descendants = HashSet::from([pid]);
    for _ in 0..MAX_ANCESTORS {
        let children = processes.values().filter(|process| descendants.contains(&process.ppid)
            && process.uid == identity.uid && !descendants.contains(&process.pid)).map(|process| process.pid).collect::<Vec<_>>();
        if children.is_empty() { break; }
        descendants.extend(children);
        if descendants.len() > 256 { return Err("Managed process tree exceeds safe scan limit".into()); }
    }
    let before = descendants.iter().filter_map(|pid| system::native(*pid).map(|identity| (*pid, identity))).collect::<HashMap<_, _>>();
    if before.get(&pid) != Some(&identity) { return Err("Managed root changed during port scan".into()); }
    let mut pids = descendants.into_iter().collect::<Vec<_>>();
    pids.sort_unstable();
    let pids = pids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let output = system::run("/usr/sbin/lsof", &["-nP", "-a", "-p", &pids, "-iTCP", "-sTCP:LISTEN", "-F0puftnT"], command_deadline(deadline))?;
    if !(output.code == Some(1) && output.stdout.is_empty() && output.stderr.is_empty()) { system::checked(&output, "lsof")?; }
    if system::native(pid).as_ref() != Some(&identity) { return Err("Managed root changed during port scan".into()); }
    let mut ports = parse::lsof(&output.stdout)?.into_iter().filter(|listener| before.get(&listener.pid)
        .map(|identity| system::native(listener.pid).as_ref() == Some(identity)).unwrap_or(false))
        .map(|listener| listener.endpoint.port).collect::<Vec<_>>();
    ports.sort_unstable();
    ports.dedup();
    Ok(ports)
}
