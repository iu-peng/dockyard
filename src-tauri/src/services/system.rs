//! Bounded system commands and native macOS process identity. No shell is used.
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub(super) const COMMAND_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_OUTPUT: usize = 8 * 1024 * 1024;

#[derive(Debug)]
pub(super) struct Output {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

/// Pipes are drained without blocking, including when the child produces more than pipe capacity.
pub(super) fn run(program: &str, args: &[&str], deadline: Instant) -> Result<Output, String> {
    use std::os::fd::AsRawFd;
    let mut child = Command::new(program).args(args).env("LC_ALL", "C")
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e| format!("Cannot execute {program}: {e}. Check macOS sandbox/process permissions."))?;
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    for fd in [stdout.as_raw_fd(), stderr.as_raw_fd()] {
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Cannot configure bounded {program} output: {}", std::io::Error::last_os_error()));
        }
    }
    let mut out = Vec::new();
    let mut err = Vec::new();
    loop {
        let result = drain(&mut stdout, &mut out).and_then(|_| drain(&mut stderr, &mut err));
        if let Err(error) = result {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{program}: {error}"));
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                drain(&mut stdout, &mut out)?;
                drain(&mut stderr, &mut err)?;
                return Ok(Output { code: status.code(), stdout: out, stderr: String::from_utf8_lossy(&err).trim().to_string() });
            }
            Ok(None) => {}
            Err(e) => { let _ = child.kill(); let _ = child.wait(); return Err(format!("Cannot wait for {program}: {e}")); }
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{program} scan timed out; previous services were retained."));
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn drain(reader: &mut impl Read, target: &mut Vec<u8>) -> Result<(), String> {
    let mut buffer = [0u8; 8192];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => return Ok(()),
            Ok(n) => {
                if target.len() + n > MAX_OUTPUT { return Err("system output exceeded 8 MiB limit".into()); }
                target.extend_from_slice(&buffer[..n]);
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(format!("Cannot read system output: {e}")),
        }
    }
}

pub(super) fn checked(output: &Output, program: &str) -> Result<(), String> {
    if output.code != Some(0) {
        return Err(format!("{program} failed (status {:?}): {}. Check macOS sandbox/process permissions.", output.code, output.stderr));
    }
    let lower = output.stderr.to_ascii_lowercase();
    if ["not permitted", "permission denied", "sandbox", "can't stat", "cannot stat"].iter().any(|s| lower.contains(s)) {
        return Err(format!("{program} scan is restricted by macOS sandbox/process permissions: {}", output.stderr));
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct NativeIdentity {
    pub pid: u32,
    pub ppid: u32,
    pub uid: u32,
    pub start: String,
    pub executable: String,
}

#[cfg(target_os = "macos")]
#[repr(C)]
struct BsdInfo {
    flags: u32, status: u32, xstatus: u32, pid: u32, ppid: u32,
    uid: u32, gid: u32, ruid: u32, rgid: u32, svuid: u32, svgid: u32, reserved: u32,
    comm: [u8; 16], name: [u8; 32],
    nfiles: u32, pgid: u32, pjobc: u32, tdev: u32, tpgid: u32, nice: i32,
    start_sec: u64, start_usec: u64,
}

#[cfg(target_os = "macos")]
#[link(name = "proc")]
extern "C" {
    fn proc_pidinfo(pid: i32, flavor: i32, arg: u64, buffer: *mut libc::c_void, size: i32) -> i32;
    fn proc_pidpath(pid: i32, buffer: *mut libc::c_void, size: u32) -> i32;
}

#[cfg(target_os = "macos")]
pub(super) fn native(pid: u32) -> Option<NativeIdentity> {
    if pid <= 1 || pid > i32::MAX as u32 { return None; }
    let mut info: BsdInfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<BsdInfo>() as i32;
    let count = unsafe { proc_pidinfo(pid as i32, 3, 0, &mut info as *mut _ as *mut _, size) };
    if count != size || info.pid != pid || info.start_sec == 0 || info.status == 5 { return None; }
    let mut path = [0u8; 4096];
    let count = unsafe { proc_pidpath(pid as i32, path.as_mut_ptr() as *mut _, path.len() as u32) };
    if count <= 0 { return None; }
    let end = path.iter().position(|b| *b == 0).unwrap_or(count as usize);
    let executable = std::str::from_utf8(&path[..end]).ok()?.to_string();
    // Repeat BSD query after reading the executable: reject identity changes during inspection.
    let mut check: BsdInfo = unsafe { std::mem::zeroed() };
    if unsafe { proc_pidinfo(pid as i32, 3, 0, &mut check as *mut _ as *mut _, size) } != size
        || (info.start_sec, info.start_usec, info.uid) != (check.start_sec, check.start_usec, check.uid) { return None; }
    Some(NativeIdentity { pid, ppid: info.ppid, uid: info.uid,
        start: format!("{}.{:06}", info.start_sec, info.start_usec), executable })
}

#[cfg(not(target_os = "macos"))]
pub(super) fn native(_pid: u32) -> Option<NativeIdentity> { None }

/// Classification comes from the actual native executable, never a language guessed from
/// command arguments. A known Docker Desktop port proxy is the sole desktop-app exception.
pub(super) fn runtime(executable: &str, command: &str) -> Option<&'static str> {
    let lower = executable.to_ascii_lowercase();
    let name = Path::new(&lower).file_name()?.to_str()?;
    if lower.contains("/docker.app/") && name == "com.docker.backend" { return Some("docker"); }
    // Framework Python and IDE-bundled Java are real interpreters too. App/system
    // locations remain read-only through the separate control permission check.
    if versioned(name, "python") { return Some("python"); }
    if name == "java" { return Some("java"); }
    if excluded_executable(executable, command) { return None; }
    if versioned(name, "ruby") { return Some("ruby"); }
    if versioned(name, "php") || versioned(name, "php-fpm") { return Some("php"); }
    match name {
        "node" | "nodejs" => Some("node"),
        "bun" | "bun-debug" => Some("bun"),
        "deno" => Some("deno"),
        "java" => Some("java"),
        "dotnet" => Some("dotnet"),
        "redis-server" | "redis-stack-server" | "valkey-server" => Some("redis"),
        "postgres" | "postmaster" => Some("postgresql"),
        "mysqld" | "mariadbd" => Some("mysql"),
        "mongod" | "mongos" => Some("mongodb"),
        "nginx" => Some("nginx"),
        "caddy" => Some("caddy"),
        "docker" | "dockerd" | "docker-proxy" | "com.docker.backend" => Some("docker"),
        "ssh" => Some("ssh"),
        _ => None,
    }
}

fn versioned(name: &str, prefix: &str) -> bool {
    let Some(version) = name.strip_prefix(prefix) else { return false; };
    version.is_empty() || (version.as_bytes().first().is_some_and(u8::is_ascii_digit)
        && version.bytes().all(|b| b.is_ascii_digit() || b == b'.'))
}

/// Unknown listeners are useful only when they are this user's standalone CLI programs.
/// macOS/desktop helpers do not become development services just because they own a TCP socket.
pub(super) fn classification(executable: &str, command: &str, uid: u32) -> Option<&'static str> {
    if let Some(runtime) = runtime(executable, command) { return Some(runtime); }
    if uid != unsafe { libc::geteuid() } || excluded_executable(executable, command)
        || protected(command) { return None; }
    let lower = executable.to_ascii_lowercase();
    if ["/usr/bin/", "/bin/", "/usr/sbin/", "/sbin/"].iter().any(|prefix| lower.starts_with(prefix)) { return None; }
    let name = Path::new(&lower).file_name()?.to_str()?;
    if name.contains("helper") || name.contains("crashpad") || name.contains("electron")
        || matches!(name, "sh" | "bash" | "zsh" | "fish" | "ps" | "lsof" | "kill" | "pkill" | "killall" | "sudo" | "osascript" | "open" | "login" | "launchd" | "xpcproxy") { return None; }
    Some("other")
}

pub(super) fn http_capable(runtime: &str) -> bool {
    !matches!(runtime, "redis" | "postgresql" | "mysql" | "mongodb" | "ssh" | "docker")
}

pub(super) fn js_runtime(executable: &str, command: &str) -> bool {
    matches!(runtime(executable, command), Some("node" | "bun"))
}

pub(super) fn excluded_executable(executable: &str, command: &str) -> bool {
    let lower = executable.to_ascii_lowercase();
    lower.contains(".app/") || lower.contains("electron")
        || ["/system/", "/usr/libexec/", "/library/apple/", "/library/privilegedhelpertools/"].iter().any(|prefix| lower.starts_with(prefix))
        || command.to_ascii_lowercase().contains("--type=")
}

pub(super) fn protected(command: &str) -> bool {
    let cmd = command.to_ascii_lowercase();
    cmd.contains("god daemon") || cmd.starts_with("pm2 ")
        || cmd.split_whitespace().any(|word| word.ends_with("/pm2/bin/pm2") || word.ends_with("/pm2/lib/daemon.js"))
        || cmd.contains(".app/")
        || cmd.contains("--type=") || cmd.contains("extensionhost") || cmd.contains("extension-host")
        || cmd.contains("vscode-server") || cmd.contains("code-server")
        || cmd.contains("/typescript/lib/tsserver") || cmd.contains("/typescript/lib/typingsinstaller")
}

/// Probe only the numeric local listener address; no DNS, redirects, proxy, body, or arbitrary path.
/// Only an actual HTTP response earns a URL. Wildcard bindings are reached through loopback.
pub(super) fn http_url(address: &str, port: u16, family: &str, deadline: Instant) -> Option<String> {
    if Instant::now() >= deadline { return None; }
    let address = if address == "*" || address == "0.0.0.0" { "127.0.0.1" }
        else if address == "::" { "::1" } else { address };
    let ip: IpAddr = address.parse().ok()?;
    // Restrict probes to loopback. LAN-only services remain visible without a guessed URL.
    if !ip.is_loopback() { return None; }
    if (family == "IPv6") != ip.is_ipv6() { return None; }
    let remaining = deadline.saturating_duration_since(Instant::now()).min(Duration::from_millis(120));
    if remaining.is_zero() { return None; }
    let mut stream = TcpStream::connect_timeout(&SocketAddr::new(ip, port), remaining).ok()?;
    stream.set_read_timeout(Some(remaining)).ok()?;
    stream.set_write_timeout(Some(remaining)).ok()?;
    let host = if ip.is_ipv6() { format!("[{ip}]:{port}") } else { format!("{ip}:{port}") };
    stream.write_all(format!("HEAD / HTTP/1.0\r\nHost: {host}\r\nConnection: close\r\n\r\n").as_bytes()).ok()?;
    let mut bytes = [0u8; 128];
    let n = stream.read(&mut bytes).ok()?;
    let line = std::str::from_utf8(&bytes[..n]).ok()?.split("\r\n").next()?;
    let mut fields = line.split_whitespace();
    if !matches!(fields.next(), Some("HTTP/1.0" | "HTTP/1.1")) { return None; }
    let code = fields.next()?;
    if code.len() != 3 || !code.bytes().all(|b| b.is_ascii_digit()) || !matches!(code.parse::<u16>().ok()?, 100..=599) { return None; }
    Some(format!("http://{host}"))
}
