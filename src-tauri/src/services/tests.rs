use super::*;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

static EXTERNAL_TESTS: Mutex<()> = Mutex::new(());

fn process(pid: u32, ppid: u32, executable: &str, command: &str) -> Process {
    Process { identity: NativeIdentity { pid, ppid, uid: unsafe { libc::geteuid() }, start: format!("1000.{pid:06}"), executable: executable.into() }, command: command.into() }
}

#[test]
fn native_executable_recognizes_mutated_next_title_and_excludes_electron() {
    assert_eq!(system::runtime("/opt/homebrew/bin/node", "next-server (v15.2.0)"), Some("node"));
    assert_eq!(system::runtime("/Users/me/.bun/bin/bun", "my-service"), Some("bun"));
    assert_eq!(system::runtime("/Applications/Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper", "node"), None);
    assert_eq!(system::runtime("/opt/node", "node --type=utility"), None);
    assert_eq!(system::runtime("/bin/python", "node"), Some("python"));
    assert_eq!(system::runtime("/opt/node", "node /projects/electron-helper-website/server.js"), Some("node"));
    assert!(!system::protected("node /opt/lib/node_modules/pm2/lib/ProcessContainerFork.js"));
    assert!(system::protected("PM2 v6.0: God Daemon (/Users/me/.pm2)"));
    assert!(system::protected("node /opt/lib/node_modules/pm2/bin/pm2 start server.js"));
}

#[test]
fn tree_boundary_crosses_only_package_runner_noninteractive_shell() {
    let editor = process(110, 1, "/Applications/Code.app/Contents/MacOS/Electron", "Code");
    let terminal = process(111, 110, "/bin/zsh", "/bin/zsh -il");
    let npm = process(112, 111, "/opt/bin/node", "npm run dev");
    let shell = process(113, 112, "/bin/sh", "sh -c next dev");
    let next = process(114, 113, "/opt/bin/node", "next-server (v15)");
    let child = process(115, 114, "/opt/bin/node", "node worker.js");
    let pm2 = process(116, 111, "/opt/bin/node", "PM2 v6.0: God Daemon");
    let pm2_child = process(117, 116, "/opt/bin/node", "node server.js");
    let processes = [editor, terminal, npm, shell, next, child, pm2, pm2_child].into_iter()
        .map(|process| (process.identity.pid, process)).collect::<HashMap<_, _>>();
    let tree = stop_tree(&processes[&114], &ancestry(114, &processes), &processes);
    assert_eq!(tree.iter().map(|p| p.identity.pid).collect::<Vec<_>>(), [112, 114, 115]);
    let tree = stop_tree(&processes[&117], &ancestry(117, &processes), &processes);
    assert_eq!(tree.iter().map(|p| p.identity.pid).collect::<Vec<_>>(), [117]);
    let mut orchestrator = processes.clone();
    orchestrator.get_mut(&112).unwrap().command = "node /tools/arbitrary-agent-cli.js".into();
    assert_eq!(stop_tree(&orchestrator[&114], &ancestry(114, &orchestrator), &orchestrator)[0].identity.pid, 114);
    let mut interactive = processes.clone();
    interactive.get_mut(&113).unwrap().command = "sh -ic next dev".into();
    let tree = stop_tree(&interactive[&114], &ancestry(114, &interactive), &interactive);
    assert_eq!(tree[0].identity.pid, 114);
}

#[test]
fn backpack_launchers_and_trimmed_npm_title_keep_shell_boundary() {
    let shell = process(120, 1, "/bin/zsh", "zsh -ic npm run dev");
    let npm = process(121, 120, "/opt/node", "npm   ");
    let backpack = process(122, 121, "/opt/node", "node /project/node_modules/.bin/backpack dev");
    let dev = process(123, 122, "/opt/node", "node /project/node_modules/backpack-core/bin/dev");
    let listener = process(124, 123, "/opt/node", "node /project/server.js");
    let table = [shell, npm, backpack, dev, listener].into_iter().map(|p| (p.identity.pid, p)).collect::<HashMap<_, _>>();
    let tree = stop_tree(&table[&124], &ancestry(124, &table), &table);
    assert_eq!(tree.iter().map(|p| p.identity.pid).collect::<Vec<_>>(), [121, 122, 123, 124]);
    assert!(is_package_runner(&process(125, 1, "/opt/node", "npm")));
    assert!(!is_package_runner(&process(126, 1, "/opt/node", "npm-agent")));
    assert!(!is_package_runner(&process(127, 1, "/opt/node", "node /agent.js --tool /npm-cli.js")));
}

#[test]
fn ancestry_cycles_are_bounded_and_foreign_owner_is_not_stoppable() {
    let a = process(100, 101, "/opt/node", "node a.js");
    let mut b = process(101, 100, "/opt/node", "node b.js");
    b.identity.uid = unsafe { libc::geteuid() }.wrapping_add(1);
    let processes = [(100, a), (101, b)].into_iter().collect();
    assert_eq!(ancestry(100, &processes).len(), 1);
    assert_eq!(stop_tree(&processes[&100], &ancestry(100, &processes), &processes).len(), 1);
    assert!(!processes[&101].controllable());
}

#[test]
fn resolves_manifest_name_and_root_outside_dependency_cache() {
    let temp = tempfile::tempdir().unwrap();
    std::fs::write(temp.path().join("package.json"), r#"{"name":"@fixture/actual-project"}"#).unwrap();
    let cwd = temp.path().join("node_modules/next/dist/server");
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::write(cwd.join("package.json"), r#"{"name":"wrong-dependency"}"#).unwrap();
    assert_eq!(find_project(&cwd), Some(("@fixture/actual-project".into(), temp.path().to_string_lossy().into())));
    let sub = temp.path().join("src/app");
    std::fs::create_dir_all(&sub).unwrap();
    assert_eq!(find_project(&sub).unwrap().0, "@fixture/actual-project");
    std::fs::write(temp.path().join("package.json"), "not json").unwrap();
    assert!(find_project(&sub).is_none());
}

#[test]
fn json_contract_uses_camel_case_and_never_accepts_ui_pid() {
    let request: StopRequest = serde_json::from_str(r#"{"id":"tcp:1:fake","scope":"listener","force":false,"pid":42}"#).unwrap();
    let mut manager = ServiceManager::default();
    assert!(manager.stop(request, &[]).unwrap_err().contains("server scan"));
    let identity = ProcessIdentity { pid: 42, start_time: "1.123456".into(), command: "next-server".into() };
    let value = serde_json::to_value(identity).unwrap();
    assert_eq!(value["startTime"], "1.123456");
    assert!(value.get("start_time").is_none());
}

#[test]
fn bounded_command_times_out_and_does_not_deadlock_on_large_output() {
    let start = Instant::now();
    let error = system::run("/bin/sleep", &["10"], start + Duration::from_millis(80)).unwrap_err();
    assert!(error.contains("timed out"));
    assert!(start.elapsed() < Duration::from_secs(2));
    let output = system::run("/usr/bin/yes", &["x"], Instant::now() + Duration::from_millis(150));
    assert!(output.is_err());
}

#[cfg(target_os = "macos")]
struct NodeFixture {
    child: Child,
    directory: tempfile::TempDir,
    state: serde_json::Value,
    extra: Vec<NativeIdentity>,
}

#[cfg(target_os = "macos")]
impl NodeFixture {
    fn spawn(script: &str, package: bool) -> Self {
        let directory = tempfile::tempdir().unwrap();
        if package { std::fs::write(directory.path().join("package.json"), r#"{"name":"@dockyard/external-tcp-fixture"}"#).unwrap(); }
        let file = directory.path().join("fixture.cjs");
        std::fs::write(&file, script).unwrap();
        let child = Command::new(std::env::var("DOCKYARD_TEST_NODE").unwrap_or_else(|_| "node".into()))
            .arg(&file).current_dir(directory.path()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::inherit())
            .spawn().expect("real Node executable is required for macOS service end-to-end tests");
        let mut fixture = Self { child, directory, state: serde_json::Value::Null, extra: Vec::new() };
        let state_file = fixture.directory.path().join("state.json");
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if let Ok(bytes) = std::fs::read(&state_file) {
                if let Ok(value) = serde_json::from_slice(&bytes) { fixture.state = value; break; }
            }
            assert!(fixture.child.try_wait().unwrap().is_none(), "Node fixture exited before becoming ready");
            assert!(Instant::now() < deadline, "Node fixture did not become ready");
            std::thread::sleep(Duration::from_millis(20));
        }
        if let Some(pid) = fixture.state.get("childPid").and_then(|value| value.as_u64()) {
            fixture.extra.push(system::native(pid as u32).expect("native child identity"));
        }
        if let Some(pids) = fixture.state.get("trackedPids").and_then(|value| value.as_array()) {
            for pid in pids.iter().filter_map(|value| value.as_u64()) {
                fixture.extra.push(system::native(pid as u32).expect("native fixture descendant identity"));
            }
        }
        fixture
    }
    fn pid(&self) -> u32 { self.child.id() }
}

#[cfg(target_os = "macos")]
impl Drop for NodeFixture {
    fn drop(&mut self) {
        // Only this test's spawned Child and identities of its explicitly created children.
        let _ = self.child.kill();
        let _ = self.child.wait();
        for identity in &self.extra {
            if system::native(identity.pid).map(|current| current.start == identity.start && current.executable == identity.executable).unwrap_or(false) {
                unsafe { libc::kill(identity.pid as i32, libc::SIGKILL); }
            }
        }
    }
}

#[test]
#[cfg(target_os = "macos")]
fn external_node_tcp_fixture_merges_ports_titles_addresses_and_http_then_stops() {
    let _lock = EXTERNAL_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let mut fixture = NodeFixture::spawn(r#"
const net = require('node:net'); const http = require('node:http'); const fs = require('node:fs');
process.title = 'next-server (v99.0.0-fixture)';
const tcp = net.createServer(s => { s.on('error', () => {}); s.on('data', () => s.end('NOT HTTP\r\n')); });
const second = net.createServer(s => { s.on('error', () => {}); s.on('data', () => s.end()); });
const web = http.createServer((req,res) => { res.writeHead(200); res.end('fixture'); });
Promise.all([new Promise(r => tcp.listen(0,'127.0.0.1',r)), new Promise(r => second.listen(0,'::1',r)), new Promise(r => web.listen(0,'127.0.0.1',r))]).then(() => fs.writeFileSync('state.json',JSON.stringify({tcp:tcp.address().port,second:second.address().port,http:web.address().port})));
"#, true);
    let mut unrelated = NodeFixture::spawn(r#"
const net=require('node:net'),fs=require('node:fs');const s=net.createServer(c=>{c.on('error',()=>{});c.on('data',()=>c.end('NOT HTTP\\r\\n'));});s.listen(0,'127.0.0.1',()=>fs.writeFileSync('state.json',JSON.stringify({port:s.address().port})));
"#, true);
    let unrelated_start = process_start_time(unrelated.pid()).unwrap();
    let mut manager = ServiceManager::default();
    let mut scan = manager.scan(&[]).expect("real system scan must succeed (requires macOS process permissions)");
    // Cached probes make progress through ambient listeners without depending on their count/order.
    for _ in 0..3 {
        if scan.services.iter().find(|s| s.pid == fixture.pid()).map(|s| s.endpoints.iter().any(|e| e.url.is_some())).unwrap_or(false) { break; }
        scan = manager.scan(&[]).unwrap();
    }
    let service = scan.services.iter().find(|service| service.pid == fixture.pid()).expect("external Node listener");
    assert_eq!(service.name, "@dockyard/external-tcp-fixture");
    assert_eq!(service.runtime, "node");
    assert_eq!(service.source, "external");
    assert!(service.command.contains("next-server"));
    assert!(service.can_stop);
    assert_eq!(service.endpoints.len(), 3);
    assert!(service.endpoints.iter().any(|ep| ep.address == "::1" && ep.family == "IPv6"));
    let tcp_port = fixture.state["tcp"].as_u64().unwrap() as u16;
    let http_port = fixture.state["http"].as_u64().unwrap() as u16;
    assert!(service.endpoints.iter().find(|ep| ep.port == tcp_port).unwrap().url.is_none());
    assert!(service.endpoints.iter().find(|ep| ep.port == http_port).unwrap().url.as_ref().unwrap().starts_with("http://127.0.0.1:"));
    let id = service.id.clone();
    let start = service.start_time.clone();
    assert_eq!(process_start_time(fixture.pid()).unwrap(), start);
    let managed = manager.scan(&[(fixture.pid(), start.clone())]).unwrap();
    assert_eq!(managed.services.iter().find(|s| s.id == id).unwrap().source, "app");
    let stale = manager.scan(&[(fixture.pid(), "wrong-start".into())]).unwrap();
    assert_eq!(stale.services.iter().find(|s| s.id == id).unwrap().source, "external");
    let ports = listening_ports_for_tree(fixture.pid()).unwrap();
    assert!(ports.contains(&tcp_port) && ports.contains(&http_port));
    // Tamper only with server test state to simulate PID reuse; no signal may be sent.
    manager.snapshots.get_mut(&id).unwrap().listener.identity.start = "stale-native-start".into();
    assert!(manager.stop(StopRequest { id: id.clone(), scope: "listener".into(), force: true }, &[]).unwrap_err().contains("identity changed"));
    assert!(fixture.child.try_wait().unwrap().is_none());
    manager.scan(&[]).unwrap();
    let result = manager.stop(StopRequest { id, scope: "listener".into(), force: false }, &[]).unwrap();
    assert!(!result.requires_force, "{}", result.message);
    fixture.child.wait().unwrap();
    assert!(unrelated.child.try_wait().unwrap().is_none(), "targeted stop killed an unrelated owned Node service");
    assert_eq!(process_start_time(unrelated.pid()).unwrap(), unrelated_start);
    let after = manager.scan(&[]).unwrap();
    assert!(after.services.iter().any(|s| s.pid == unrelated.pid()
        && s.endpoints.iter().any(|e| e.port == unrelated.state["port"].as_u64().unwrap() as u16)));
}

#[test]
#[cfg(target_os = "macos")]
fn external_node_ignoring_term_requires_explicit_force_and_unknown_fallback() {
    let _lock = EXTERNAL_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let mut fixture = NodeFixture::spawn(r#"
const net=require('node:net'),fs=require('node:fs');
process.on('SIGTERM',()=>{});
const server=net.createServer(s=>s.on('error',()=>{}));
server.listen(0,'127.0.0.1',()=>fs.writeFileSync('state.json',JSON.stringify({port:server.address().port})));
"#, false);
    let mut manager = ServiceManager::default();
    let scan = manager.scan(&[]).unwrap();
    let service = scan.services.iter().find(|s| s.pid == fixture.pid()).unwrap();
    assert_eq!(service.name, "未知项目");
    let id = service.id.clone();
    let result = manager.stop(StopRequest { id: id.clone(), scope: "listener".into(), force: false }, &[]).unwrap();
    assert!(result.requires_force);
    assert!(fixture.child.try_wait().unwrap().is_none());
    // Refresh must retain the original pending targets rather than authorize any new children.
    manager.scan(&[]).unwrap();
    let result = manager.stop(StopRequest { id, scope: "listener".into(), force: true }, &[]).unwrap();
    assert!(!result.requires_force);
    fixture.child.wait().unwrap();
}

#[test]
#[cfg(target_os = "macos")]
fn external_node_supervisor_restart_is_reported_without_killing_replacement() {
    let _lock = EXTERNAL_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let mut fixture = NodeFixture::spawn(r#"
const cp=require('node:child_process'), fs=require('node:fs'); let port=0, current;
const code=`const net=require('node:net'); const s=net.createServer(c=>c.on('error',()=>{})); s.listen(Number(process.argv[1]),'127.0.0.1',()=>process.send({port:s.address().port}));`;
function launch(){current=cp.spawn(process.execPath,['-e',code,String(port)],{stdio:['ignore','ignore','ignore','ipc']});current.on('message',v=>{port=v.port;fs.writeFileSync('state.json',JSON.stringify({childPid:current.pid,port}));});current.on('exit',()=>setTimeout(launch,15));} launch();
"#, true);
    let child_pid = fixture.state["childPid"].as_u64().unwrap() as u32;
    let mut manager = ServiceManager::default();
    let scan = manager.scan(&[]).unwrap();
    let id = scan.services.iter().find(|s| s.pid == child_pid).unwrap().id.clone();
    let result = manager.stop(StopRequest { id, scope: "listener".into(), force: false }, &[]).unwrap();
    let after = manager.scan(&[]).unwrap();
    let replacement = after.services.iter().find(|s| s.endpoints.iter().any(|e| e.port == fixture.state["port"].as_u64().unwrap() as u16)).unwrap();
    assert_ne!(replacement.pid, child_pid);
    fixture.extra.push(system::native(replacement.pid).unwrap());
    assert!(result.message.contains("supervisor"), "{}", result.message);
    // Kill only this fixture's supervisor; Drop then cleans its explicitly captured children.
    fixture.child.kill().unwrap();
    fixture.child.wait().unwrap();
}

#[test]
#[cfg(target_os = "macos")]
fn force_tree_does_not_authorize_children_created_after_original_term() {
    let _lock = EXTERNAL_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let mut fixture = NodeFixture::spawn(r#"
const cp=require('node:child_process'),net=require('node:net'),fs=require('node:fs');let child;
const s=net.createServer(c=>{c.on('error',()=>{});c.on('data',()=>c.end('NOT HTTP\r\n'));});
s.listen(0,'127.0.0.1',()=>fs.writeFileSync('state.json',JSON.stringify({port:s.address().port})));
process.on('SIGTERM',()=>{if(child)return;const code=`const net=require('node:net');const s=net.createServer(c=>{c.on('error',()=>{});c.on('data',()=>c.end('NOT HTTP\\r\\n'));});s.listen(0,'127.0.0.1',()=>process.send({port:s.address().port}));`;child=cp.spawn(process.execPath,['-e',code],{stdio:['ignore','ignore','ignore','ipc']});child.on('message',v=>fs.writeFileSync('spawned.json',JSON.stringify({childPid:child.pid,port:v.port})));});
"#, true);
    let mut manager = ServiceManager::default();
    let initial = manager.scan(&[]).unwrap();
    let id = initial.services.iter().find(|s| s.pid == fixture.pid()).unwrap().id.clone();
    let result = manager.stop(StopRequest { id: id.clone(), scope: "tree".into(), force: false }, &[]).unwrap();
    assert!(result.requires_force);
    let state: serde_json::Value = serde_json::from_slice(&std::fs::read(fixture.directory.path().join("spawned.json")).unwrap()).unwrap();
    let child_pid = state["childPid"].as_u64().unwrap() as u32;
    let child_identity = system::native(child_pid).unwrap();
    fixture.extra.push(child_identity.clone());
    manager.scan(&[]).unwrap();
    let result = manager.stop(StopRequest { id, scope: "tree".into(), force: true }, &[]).unwrap();
    assert!(!result.requires_force);
    fixture.child.wait().unwrap();
    let child = system::native(child_pid).expect("newly spawned child must survive force of original tree");
    assert_eq!(child.start, child_identity.start);
    let after = manager.scan(&[]).unwrap();
    assert!(after.services.iter().any(|service| service.pid == child_pid
        && service.endpoints.iter().any(|endpoint| endpoint.port == state["port"].as_u64().unwrap() as u16)));
}

#[cfg(target_os = "macos")]
fn backpack_fixture() -> NodeFixture {
    NodeFixture::spawn(r#"
const fs=require('node:fs'),cp=require('node:child_process');
fs.mkdirSync('node_modules/.bin',{recursive:true});fs.mkdirSync('node_modules/backpack-core/bin',{recursive:true});
fs.writeFileSync('npm.cjs', `process.title='npm   ';const cp=require('node:child_process'),fs=require('node:fs');const child=cp.fork('node_modules/.bin/backpack',['dev'],{stdio:['ignore','ignore','ignore','ipc']});child.on('message',v=>fs.writeFileSync('state.json',JSON.stringify({...v,npmPid:process.pid,trackedPids:[process.ppid,process.pid,...v.trackedPids]})));setInterval(()=>{},1000);`);
fs.writeFileSync('node_modules/.bin/backpack', `const cp=require('node:child_process');const child=cp.fork('node_modules/backpack-core/bin/dev',[],{stdio:['ignore','ignore','ignore','ipc']});child.on('message',v=>process.send({...v,trackedPids:[process.pid,...v.trackedPids]}));setInterval(()=>{},1000);`);
fs.writeFileSync('node_modules/backpack-core/bin/dev', `const cp=require('node:child_process');const child=cp.fork('server.cjs',[],{stdio:['ignore','ignore','ignore','ipc']});child.on('message',v=>process.send({...v,trackedPids:[process.pid,...v.trackedPids]}));setInterval(()=>{},1000);`);
fs.writeFileSync('server.cjs', `const net=require('node:net');const s=net.createServer(c=>{c.on('error',()=>{});c.on('data',()=>c.end('NOT HTTP\\r\\n'));});s.listen(0,'127.0.0.1',()=>process.send({listenerPid:process.pid,port:s.address().port,trackedPids:[process.pid]}));`);
// The pipe remains open, so the interactive shell waits in read even after npm exits.
const shell=cp.spawn('/bin/sh',['-ic','"$DOCKYARD_FIXTURE_NODE" npm.cjs & wait; read keep_open'],{env:{...process.env,DOCKYARD_FIXTURE_NODE:process.execPath},stdio:['pipe','ignore','ignore']});
setInterval(()=>{},1000);
"#, true)
}

#[test]
#[cfg(target_os = "macos")]
fn backpack_listener_stop_retains_real_launchers_then_tree_stop_cleans_only_project() {
    let _lock = EXTERNAL_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let mut unrelated = NodeFixture::spawn(r#"
const net=require('node:net'),fs=require('node:fs');const s=net.createServer(c=>{c.on('error',()=>{});c.on('data',()=>c.end('NOT HTTP\\r\\n'));});s.listen(0,'127.0.0.1',()=>fs.writeFileSync('state.json',JSON.stringify({port:s.address().port})));
"#, true);
    let unrelated_identity = system::native(unrelated.pid()).unwrap();
    for initial_scope in ["listener", "tree"] {
        let fixture = backpack_fixture();
        let listener_pid = fixture.state["listenerPid"].as_u64().unwrap() as u32;
        let npm_pid = fixture.state["npmPid"].as_u64().unwrap() as u32;
        let shell = fixture.extra[0].clone();
        let mut manager = ServiceManager::default();
        let before = manager.scan(&[]).unwrap();
        let service = before.services.iter().find(|s| s.pid == listener_pid).unwrap();
        assert_eq!(service.tree_root.as_ref().unwrap().pid, npm_pid, "Backpack/npm root was not recognized");
        let id = service.id.clone();
        let captured = manager.snapshots[&id].tree.iter().map(|p| p.identity.pid).collect::<Vec<_>>();
        assert_eq!(captured.len(), 4);
        assert!(!captured.contains(&shell.pid));
        let stopped = manager.stop(StopRequest { id: id.clone(), scope: initial_scope.into(), force: false }, &[]).unwrap();
        assert!(!stopped.requires_force, "{}", stopped.message);
        if initial_scope == "listener" {
            assert!(stopped.message.contains("启动器仍在运行"), "{}", stopped.message);
            // Portless launchers stay actionable beyond the force-confirmation TTL and even
            // after pending-stop bookkeeping is cleared; their original targets never expand.
            manager.pending_stops.clear();
            manager.retained_trees.get_mut(&id).unwrap().scanned_at = Instant::now() - Duration::from_secs(121);
            let after = manager.scan(&[]).unwrap();
            let residual = after.services.iter().find(|s| s.id == id).expect("known live launchers must remain visible");
            assert_eq!(residual.status, "launcher-only");
            assert!(residual.endpoints.is_empty());
            assert_eq!(residual.pid, npm_pid);
            assert_eq!(residual.tree_root.as_ref().unwrap().pid, npm_pid);
            assert_eq!(residual.warning.as_deref(), Some("监听已停止，启动器仍在运行"));
            assert!(residual.can_stop);
            let repeated = manager.stop(StopRequest { id: id.clone(), scope: "listener".into(), force: false }, &[]).unwrap();
            assert!(repeated.message.contains("监听进程已退出"));
            let stopped = manager.stop(StopRequest { id: id.clone(), scope: "tree".into(), force: false }, &[]).unwrap();
            assert!(!stopped.requires_force, "{}", stopped.message);
        }
        let after = manager.scan(&[]).unwrap();
        assert!(!after.services.iter().any(|s| s.id == id));
        for pid in captured { assert!(system::native(pid).is_none(), "captured project PID {pid} survived tree stop"); }
        assert_eq!(system::native(shell.pid).unwrap().start, shell.start, "interactive shell was killed");
        assert!(system::native(fixture.pid()).is_some(), "generic Node orchestrator was killed");
        assert_eq!(system::native(unrelated.pid()).unwrap().start, unrelated_identity.start);
        assert!(unrelated.child.try_wait().unwrap().is_none());
        assert!(after.services.iter().any(|s| s.pid == unrelated.pid()
            && s.endpoints.iter().any(|e| e.port == unrelated.state["port"].as_u64().unwrap() as u16)));
    }
}

#[test]
fn classifies_other_tool_runtimes_from_the_native_executable() {
    for (executable, command, expected) in [
        ("/opt/homebrew/bin/python3.12", "-m http.server", "python"),
        ("/Library/Frameworks/Python.framework/Versions/3.12/Resources/Python.app/Contents/MacOS/Python", "-m http.server", "python"),
        ("/opt/homebrew/Cellar/openjdk/21.0.2/libexec/bin/java", "-jar app.jar", "java"),
        ("/usr/local/bin/dotnet", "bin/web.dll", "dotnet"),
        ("/opt/homebrew/bin/deno", "run server.ts", "deno"),
        ("/usr/local/bin/php-fpm", "--daemonize", "php"),
        ("/opt/homebrew/Cellar/ruby/3.3.1/bin/ruby", "config.ru", "ruby"),
        ("/opt/homebrew/bin/redis-server", "/etc/redis.conf", "redis"),
        ("/Library/PostgreSQL/16/bin/postgres", "", "postgresql"),
        ("/opt/homebrew/bin/mysqld", "", "mysql"),
        ("/opt/homebrew/bin/mongod", "", "mongodb"),
        ("/opt/homebrew/bin/nginx", "-g daemon off;", "nginx"),
        ("/opt/homebrew/bin/caddy", "run", "caddy"),
        ("/usr/bin/ssh", "-R 8080:localhost:80", "ssh"),
        ("/Applications/Docker.app/Contents/Resources/bin/com.docker.backend", "", "docker"),
    ] {
        assert_eq!(system::runtime(executable, command), Some(expected), "{executable}");
    }
    // A version-like suffix is not enough: pythonxy must be an actual interpreter name.
    assert_eq!(system::runtime("/opt/bin/pythonish", "serve"), None);
}

#[test]
fn unknown_listeners_only_become_other_for_this_users_cli_programs() {
    let uid = unsafe { libc::geteuid() };
    assert_eq!(system::classification("/opt/homebrew/bin/my-rust-service", "", uid), Some("other"));
    assert_eq!(system::classification("/usr/local/bin/go-web", "", uid), Some("other"));
    for system_path in ["/usr/bin/tool", "/bin/tool", "/usr/sbin/tool", "/sbin/tool"] {
        assert_eq!(system::classification(system_path, "", uid), None, "{system_path} is not a development service");
    }
    assert_eq!(system::classification("/System/Library/PrivateFrameworks/x.framework/x", "", uid), None);
    assert_eq!(system::classification("/usr/libexec/ambientd", "", uid), None);
    assert_eq!(system::classification("/opt/homebrew/bin/zsh", "zsh", uid), None);
    assert_eq!(system::classification("/opt/homebrew/bin/app-helper", "", uid), None);
    assert_eq!(system::classification("/opt/homebrew/bin/my-rust-service", "", uid.wrapping_add(1)), None);
    assert!(!system::http_capable("redis") && !system::http_capable("postgresql")
        && !system::http_capable("mysql") && !system::http_capable("mongodb")
        && !system::http_capable("ssh") && !system::http_capable("docker"));
    assert!(system::http_capable("node") && system::http_capable("python") && system::http_capable("other"));
}

#[test]
fn non_javascript_listeners_target_only_themselves() {
    let agent = process(130, 1, "/opt/homebrew/bin/node", "node /tools/arbitrary-agent-cli.js");
    let npm = process(131, 130, "/opt/node", "npm run serve");
    let python = process(132, 131, "/opt/homebrew/bin/python3.12", "-m http.server");
    let worker = process(133, 132, "/opt/homebrew/bin/python3.12", "-c serve");
    let table = [agent, npm, python, worker].into_iter().map(|p| (p.identity.pid, p)).collect::<HashMap<_, _>>();
    let tree = stop_tree(&table[&132], &ancestry(132, &table), &table);
    assert_eq!(tree.iter().map(|p| p.identity.pid).collect::<Vec<_>>(), vec![132]);
}

#[cfg(target_os = "macos")]
struct PythonFixture {
    child: Child,
    directory: tempfile::TempDir,
    state: serde_json::Value,
}

#[cfg(target_os = "macos")]
impl PythonFixture {
    fn spawn(script: &str) -> Self {
        let directory = tempfile::tempdir().unwrap();
        // A neighbouring JS manifest must never lend its name to a non-JavaScript service.
        std::fs::write(directory.path().join("package.json"), r#"{"name":"@dockyard/js-decoy"}"#).unwrap();
        let file = directory.path().join("fixture_server.py");
        std::fs::write(&file, script).unwrap();
        let child = Command::new(std::env::var("DOCKYARD_TEST_PYTHON").unwrap_or_else(|_| "python3".into()))
            .arg(&file).current_dir(directory.path()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::inherit())
            .spawn().expect("a real Python executable is required for macOS service end-to-end tests");
        let mut fixture = Self { child, directory, state: serde_json::Value::Null };
        let state_file = fixture.directory.path().join("state.json");
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            if let Ok(bytes) = std::fs::read(&state_file) {
                if let Ok(value) = serde_json::from_slice(&bytes) { fixture.state = value; break; }
            }
            assert!(fixture.child.try_wait().unwrap().is_none(), "Python fixture exited before becoming ready");
            assert!(Instant::now() < deadline, "Python fixture did not become ready");
            std::thread::sleep(Duration::from_millis(25));
        }
        fixture
    }
    fn pid(&self) -> u32 { self.child.id() }
}

#[cfg(target_os = "macos")]
impl Drop for PythonFixture {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
#[cfg(target_os = "macos")]
fn real_python_listener_is_classified_probed_and_stopped_without_touching_other_services() {
    let _lock = EXTERNAL_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let mut fixture = PythonFixture::spawn(r#"
import http.server, json, os
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'
    def do_HEAD(self):
        self.send_response(200)
        self.end_headers()
    def log_message(self, *args):
        pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
with open(os.path.join(os.getcwd(), 'state.json'), 'w') as handle:
    json.dump({'port': server.server_address[1]}, handle)
server.serve_forever()
"#);
    let mut unrelated = NodeFixture::spawn(r#"
const net=require('node:net'),fs=require('node:fs');const s=net.createServer(c=>{c.on('error',()=>{});c.on('data',()=>c.end('NOT HTTP\\r\\n'));});s.listen(0,'127.0.0.1',()=>fs.writeFileSync('state.json',JSON.stringify({port:s.address().port})));
"#, true);
    let unrelated_identity = system::native(unrelated.pid()).unwrap();

    let mut manager = ServiceManager::default();
    let mut scan = manager.scan(&[]).expect("real system scan must succeed (requires macOS process permissions)");
    for _ in 0..4 {
        if scan.services.iter().find(|service| service.pid == fixture.pid())
            .map(|service| service.endpoints.iter().any(|endpoint| endpoint.url.is_some())).unwrap_or(false) { break; }
        scan = manager.scan(&[]).unwrap();
    }
    let service = scan.services.iter().find(|service| service.pid == fixture.pid()).expect("real Python listener");
    assert_eq!(service.runtime, "python");
    assert_eq!(service.source, "external");
    assert!(service.can_stop);
    assert_ne!(service.name, "@dockyard/js-decoy", "a neighbouring package.json renamed the Python service");
    assert_eq!(service.name, Path::new(&service.executable).file_name().unwrap().to_str().unwrap());
    assert_eq!(service.directory.as_deref(),
        Some(fixture.directory.path().canonicalize().unwrap().to_string_lossy().as_ref()));
    // Non-JavaScript services never claim an unverified launcher chain.
    assert_eq!(service.tree_root.as_ref().unwrap().pid, service.pid);
    let port = fixture.state["port"].as_u64().unwrap() as u16;
    let endpoint = service.endpoints.iter().find(|endpoint| endpoint.port == port).expect("Python HTTP port");
    assert!(endpoint.url.as_deref().unwrap().starts_with("http://127.0.0.1:"));

    let id = service.id.clone();
    let result = manager.stop(StopRequest { id: id.clone(), scope: "tree".into(), force: false }, &[]).unwrap();
    assert!(!result.requires_force, "{}", result.message);
    let python_pid = fixture.pid();
    let _status = fixture.child.wait().unwrap();
    assert!(system::native(python_pid).is_none(), "Python listener survived SIGTERM");
    let after = manager.scan(&[]).unwrap();
    assert!(!after.services.iter().any(|service| service.id == id), "stopped Python listener still listed");
    assert!(!after.services.iter().any(|service| service.pid == python_pid), "reused PID row appeared");
    assert_eq!(system::native(unrelated.pid()).unwrap().start, unrelated_identity.start, "unrelated Node service was killed");
    assert!(unrelated.child.try_wait().unwrap().is_none());
}
