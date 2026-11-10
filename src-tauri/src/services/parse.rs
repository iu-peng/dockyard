use super::Endpoint;
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub(super) struct PsProcess {
    pub pid: u32,
    pub ppid: u32,
    pub uid: u32,
    pub command: String,
}

pub(super) fn ps(bytes: &[u8]) -> Result<HashMap<u32, PsProcess>, String> {
    let text = String::from_utf8_lossy(bytes);
    let mut result = HashMap::new();
    for line in text.lines().filter(|line| !line.trim().is_empty()) {
        let mut rest = line.trim_start();
        let mut numbers = [0u32; 3];
        for number in &mut numbers {
            let end = rest.find(char::is_whitespace).ok_or("Malformed ps process row")?;
            *number = rest[..end].parse().map_err(|_| "Malformed ps process identity")?;
            rest = rest[end..].trim_start();
        }
        if rest.is_empty() { return Err("ps omitted process command".into()); }
        result.insert(numbers[0], PsProcess { pid: numbers[0], ppid: numbers[1], uid: numbers[2], command: rest.to_string() });
        if result.len() > 32768 { return Err("Process table exceeds safe scan limit".into()); }
    }
    if result.is_empty() { return Err("ps returned an empty process table; check sandbox permissions".into()); }
    Ok(result)
}

#[derive(Debug, Clone)]
pub(super) struct Listener {
    pub pid: u32,
    pub uid: u32,
    pub endpoint: Endpoint,
}

#[derive(Default)]
struct File {
    family: String,
    name: Option<String>,
    listening: bool,
}

fn finish(files: &mut Vec<Listener>, pid: Option<u32>, uid: Option<u32>, file: &File) -> Result<(), String> {
    if !file.listening { return Ok(()); }
    let pid = pid.ok_or("lsof listener has no PID")?;
    let uid = uid.ok_or("lsof listener has no UID")?;
    if !matches!(file.family.as_str(), "IPv4" | "IPv6") { return Ok(()); }
    let (address, port) = endpoint(file.name.as_deref().ok_or("lsof listener has no endpoint")?)
        .ok_or("lsof returned a malformed TCP listening endpoint")?;
    files.push(Listener { pid, uid, endpoint: Endpoint { address, port, family: file.family.clone(), url: None } });
    if files.len() > 16384 { return Err("TCP listener count exceeds safe scan limit".into()); }
    Ok(())
}

/// lsof -F0 supplies NUL fields and newline record boundaries. Do not split on spaces:
/// executable names and cwd paths routinely contain spaces or non-ASCII characters.
pub(super) fn lsof(bytes: &[u8]) -> Result<Vec<Listener>, String> {
    let mut result = Vec::new();
    let mut pid = None;
    let mut uid = None;
    let mut file = File::default();
    for field in bytes.split(|b| *b == 0) {
        let field = if field.first() == Some(&b'\n') { &field[1..] } else { field };
        if field.is_empty() { continue; }
        let text = String::from_utf8_lossy(&field[1..]);
        match field[0] {
            b'p' => {
                finish(&mut result, pid, uid, &file)?;
                file = File::default();
                pid = Some(text.parse().map_err(|_| "Invalid lsof PID")?);
                uid = None;
            }
            b'u' => uid = Some(text.parse().map_err(|_| "Invalid lsof UID")?),
            b'f' => { finish(&mut result, pid, uid, &file)?; file = File::default(); }
            b't' => file.family = text.to_string(),
            b'n' => file.name = Some(text.to_string()),
            b'T' if text == "ST=LISTEN" => file.listening = true,
            _ => {}
        }
    }
    finish(&mut result, pid, uid, &file)?;
    Ok(result)
}

fn endpoint(text: &str) -> Option<(String, u16)> {
    if text.contains("->") { return None; }
    let (address, port) = text.rsplit_once(':')?;
    let port = port.parse::<u16>().ok().filter(|p| *p > 0)?;
    let address = address.strip_prefix('[').and_then(|a| a.strip_suffix(']')).unwrap_or(address);
    let numeric = match address.split_once('%') {
        Some((numeric, scope)) if !scope.is_empty() && scope.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')) => numeric,
        Some(_) => return None,
        None => address,
    };
    if address != "*" && numeric.parse::<std::net::IpAddr>().is_err() { return None; }
    Some((address.to_string(), port))
}

pub(super) fn directories(bytes: &[u8]) -> HashMap<u32, String> {
    let mut result = HashMap::new();
    let mut pid = None;
    let mut cwd = false;
    for field in bytes.split(|b| *b == 0) {
        let field = if field.first() == Some(&b'\n') { &field[1..] } else { field };
        if field.is_empty() { continue; }
        let text = String::from_utf8_lossy(&field[1..]);
        match field[0] {
            b'p' => { pid = text.parse::<u32>().ok(); cwd = false; }
            b'f' => cwd = text == "cwd",
            b'n' if cwd => {
                if let Some(pid) = pid {
                    // Never use lsof's diagnostic text as a real directory.
                    if text.starts_with('/') && !text.contains(" (readlink:") { result.insert(pid, text.into_owned()); }
                }
            }
            _ => {}
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_machine_fields_and_preserves_address_families() {
        let data = b"p42\0R1\0cnext-server (v15)\0u501\0\nf9\0tIPv4\0n*:3000\0TST=LISTEN\0\nf10\0tIPv6\0n[::1]:3000\0TST=LISTEN\0\nf11\0tIPv4\0n127.0.0.1:4000\0TST=ESTABLISHED\0\np43\0u502\0\nf2\0tIPv4\0n127.0.0.2:3000\0TST=LISTEN\0\n";
        let rows = lsof(data).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].endpoint.address, "*");
        assert_eq!(rows[1].endpoint.address, "::1");
        assert_eq!(rows[1].endpoint.family, "IPv6");
        assert_eq!(rows[2].uid, 502);
        assert_eq!(rows[2].pid, 43);
    }
    #[test]
    fn invalid_listener_does_not_silently_disappear() {
        assert!(lsof(b"p42\0u501\0\nf2\0tIPv4\0n127.0.0.1:nope\0TST=LISTEN\0").is_err());
        assert!(lsof(b"p42\0\nf2\0tIPv4\0n*:3000\0TST=LISTEN\0").is_err());
    }
    #[test]
    fn parses_full_process_title_and_cwd_spaces() {
        let processes = ps(b" 42  21  501 next-server (v15.2.0)\n 21 1 501 /path with spaces/node server.js\n").unwrap();
        assert_eq!(processes[&42].command, "next-server (v15.2.0)");
        assert_eq!(processes[&21].ppid, 1);
        let dirs = directories(b"p42\0\nfcwd\0n/tmp/project with spaces\0\n");
        assert_eq!(dirs[&42], "/tmp/project with spaces");
        assert!(ps(b"oops\n").is_err());
    }
}
