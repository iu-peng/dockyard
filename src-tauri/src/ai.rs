//! DeepSeek 命令建议：把项目目录线索整理成提示词，调用 OpenAI 兼容接口，
//! 只返回经过校验的命令候选。API Key 只在本机保存，绝不写进提示词或日志。

use crate::models::ProjectRecord;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const DEFAULT_MODEL: &str = "deepseek-chat";
pub const ENDPOINT: &str = "https://api.deepseek.com/chat/completions";

const MAX_FILES: usize = 40;
const MAX_SCRIPTS: usize = 20;
const MAX_DEPENDENCIES: usize = 40;
const MAX_MANIFESTS: usize = 5;
/// 扫描子目录的上限，避免在大型仓库里遍历整个源码树。
const MAX_DIRECTORIES: usize = 120;
const MAX_SCAN_DEPTH: usize = 3;
const MAX_SUGGESTIONS: usize = 3;
const MAX_COMMAND_CHARS: usize = 300;
const MAX_LABEL_CHARS: usize = 20;
const MAX_REASON_CHARS: usize = 120;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(50);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

/// 目录中会被跳过的内容，避免把依赖与构建产物发进提示词。
const SKIPPED_DIRECTORIES: [&str; 9] = [
    "node_modules", "target", "dist", "build", ".next", ".git", "vendor", "Pods", "coverage",
];
/// 这些隐藏文件对判断运行环境有用，其余隐藏文件不发送。
const ALLOWED_DOTFILES: [&str; 5] = [
    ".nvmrc", ".node-version", ".tool-versions", ".python-version", ".ruby-version",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AiSuggestion {
    pub label: String,
    pub command: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    pub configured: bool,
    pub model: String,
}

/// 发送给模型的项目线索；只含文件名与 manifest 摘要，不含文件内容。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProjectContext {
    pub folder: String,
    pub files: Vec<String>,
    pub manifests: Vec<ManifestContext>,
}

/// 单个 package.json 的摘要；`directory` 是相对项目根目录的 POSIX 路径，根目录为空串。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ManifestContext {
    pub directory: String,
    pub name: String,
    pub scripts: Vec<(String, String)>,
    pub package_manager: Option<String>,
    pub dependencies: Vec<String>,
}

fn lockfile_manager(root: &Path) -> Option<&'static str> {
    if root.join("pnpm-lock.yaml").exists() {
        Some("pnpm")
    } else if root.join("bun.lockb").exists() || root.join("bun.lock").exists() {
        Some("bun")
    } else if root.join("yarn.lock").exists() {
        Some("yarn")
    } else if root.join("package-lock.json").exists() {
        Some("npm")
    } else {
        None
    }
}

fn sorted_scripts(manifest: &serde_json::Value) -> Vec<(String, String)> {
    let mut scripts: Vec<(String, String)> = manifest
        .get("scripts")
        .and_then(|value| value.as_object())
        .map(|scripts| {
            scripts
                .iter()
                .filter_map(|(name, value)| {
                    value.as_str().map(|command| (name.clone(), command.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    scripts.sort_by_key(|(name, _)| match name.as_str() {
        "dev" => 0,
        "start" => 1,
        "serve" => 2,
        "build" => 3,
        "test" => 4,
        _ => 5,
    });
    scripts.truncate(MAX_SCRIPTS);
    scripts
}

fn read_manifest(directory: &Path, relative: &str, root_manager: Option<&str>) -> Option<ManifestContext> {
    let path = directory.join("package.json");
    // 超大 manifest 不发送，避免把异常文件整块读进内存。
    let manifest = fs::metadata(&path)
        .ok()
        .filter(|metadata| metadata.len() <= 512 * 1024)
        .and_then(|_| fs::read_to_string(&path).ok())
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())?;
    let mut dependencies: Vec<String> = ["dependencies", "devDependencies"]
        .iter()
        .filter_map(|key| manifest.get(key).and_then(|value| value.as_object()))
        .flat_map(|deps| deps.keys().cloned())
        .collect();
    dependencies.sort();
    dependencies.dedup();
    dependencies.truncate(MAX_DEPENDENCIES);
    Some(ManifestContext {
        directory: relative.to_string(),
        name: manifest.get("name").and_then(|value| value.as_str()).unwrap_or_default().to_string(),
        scripts: sorted_scripts(&manifest),
        package_manager: manifest
            .get("packageManager")
            .and_then(|value| value.as_str())
            .and_then(|value| value.split('@').next())
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .or_else(|| lockfile_manager(directory).map(str::to_string))
            .or_else(|| root_manager.map(str::to_string)),
        dependencies,
    })
}

/// 广度优先收集根目录与最多三层的 package.json，跳过依赖与构建产物目录。
fn collect_manifests(root: &Path, root_manager: Option<&str>) -> Vec<ManifestContext> {
    let mut manifests = Vec::new();
    let mut queue = VecDeque::from([(root.to_path_buf(), String::new(), 0usize)]);
    let mut visited = 0usize;
    while let Some((directory, relative, depth)) = queue.pop_front() {
        if visited >= MAX_DIRECTORIES || manifests.len() >= MAX_MANIFESTS {
            break;
        }
        visited += 1;
        if let Some(manifest) = read_manifest(&directory, &relative, root_manager) {
            manifests.push(manifest);
        }
        if depth >= MAX_SCAN_DEPTH {
            continue;
        }
        let Ok(entries) = fs::read_dir(&directory) else { continue };
        let mut children: Vec<(String, PathBuf)> = entries
            .flatten()
            .filter(|entry| entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false))
            .map(|entry| (entry.file_name().to_string_lossy().into_owned(), entry.path()))
            .filter(|(name, _)| !name.starts_with('.') && !SKIPPED_DIRECTORIES.contains(&name.as_str()))
            .collect();
        children.sort_by(|left, right| left.0.cmp(&right.0));
        for (name, path) in children {
            let child = if relative.is_empty() { name } else { format!("{relative}/{name}") };
            queue.push_back((path, child, depth + 1));
        }
    }
    manifests
}

pub fn collect_context(root: &Path) -> ProjectContext {
    let folder = root
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut files = Vec::new();
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == ".DS_Store" {
                continue;
            }
            let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
            if is_dir {
                if SKIPPED_DIRECTORIES.contains(&name.as_str()) {
                    continue;
                }
                files.push(format!("{name}/"));
            } else {
                if name.starts_with('.') && !ALLOWED_DOTFILES.contains(&name.as_str()) {
                    continue;
                }
                files.push(name);
            }
        }
        files.sort();
        files.truncate(MAX_FILES);
    }
    let root_manager = lockfile_manager(root);
    ProjectContext {
        folder,
        files,
        manifests: collect_manifests(root, root_manager),
    }
}

fn manifest_summary(context: &ProjectContext) -> String {
    if context.manifests.is_empty() {
        return "（未找到 package.json；不要臆造脚本，可以给出该项目类型通用的启动方式）".to_string();
    }
    context
        .manifests
        .iter()
        .enumerate()
        .map(|(index, manifest)| {
            let location = if manifest.directory.is_empty() { "根目录" } else { manifest.directory.as_str() };
            let scripts = if manifest.scripts.is_empty() {
                "（无 scripts）".to_string()
            } else {
                manifest
                    .scripts
                    .iter()
                    .map(|(name, command)| format!("{name}：{command}"))
                    .collect::<Vec<_>>()
                    .join("；")
            };
            let dependencies = if manifest.dependencies.is_empty() {
                "（无依赖记录）".to_string()
            } else {
                manifest.dependencies.join("、")
            };
            format!(
                "{}. {location}：name={}；packageManager={}；脚本：{scripts}；依赖：{dependencies}",
                index + 1,
                if manifest.name.is_empty() { "（未命名）" } else { manifest.name.as_str() },
                manifest.package_manager.as_deref().unwrap_or("（未识别）"),
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn system_prompt() -> &'static str {
    "你是 Dockyard 的项目命令助手。Dockyard 是 macOS 菜单栏应用，会以项目根目录为工作目录，用 /bin/zsh 执行你给出的命令。\n\
根据根目录条目、各层 package.json 的脚本与依赖以及用户描述，给出 1-3 条可直接执行的命令，优先开发/启动命令，其次构建、测试或打包命令。\n\
只输出 json 对象，格式：{\"suggestions\":[{\"label\":\"开发启动\",\"command\":\"pnpm dev\",\"reason\":\"package.json 有 dev 脚本且存在 pnpm-lock.yaml\"}]}\n\
约束：\n\
- label 最多 10 个汉字，reason 最多 60 个汉字；\n\
- command 必须能被 Dockyard 在项目根目录直接执行；需要进入子目录时写成 `cd 相对子目录 && 命令`，例如 `cd apps/web && pnpm dev`；\n\
- 如果 package.json 不在根目录，绝不能只给 `npm run dev` / `pnpm dev` 这类命令，必须先 cd 进该子目录，也不要假设用户已经进入子目录；\n\
- 相对路径统一使用 POSIX 分隔符，不要使用绝对路径；路径含空格时用单引号包裹；\n\
- 使用对应目录已有的包管理器，不要建议先安装依赖或修改文件；\n\
- 优先选择带 dev/start 脚本的 manifest；根目录没有 package.json 时从子目录清单里选；\n\
- 不确定时给出最可能的一条，并在 reason 中说明原因；\n\
- 不要输出 Markdown 代码块或 JSON 之外的任何文字。"
}

fn user_prompt(record: &ProjectRecord, context: &ProjectContext, description: &str) -> String {
    let files = if context.files.is_empty() {
        "（无法读取目录）".to_string()
    } else {
        context.files.join("、")
    };
    format!(
        "项目名称：{}\n目录名：{}\n项目根目录条目（最多 {MAX_FILES} 个）：{}\npackage.json 清单（相对项目根目录，最多 {MAX_MANIFESTS} 个）：\n{}\n应用当前识别的命令：{}\n应用识别问题：{}\n用户补充描述：{}",
        record.name,
        context.folder,
        files,
        manifest_summary(context),
        if record.command.trim().is_empty() { "（无）" } else { record.command.as_str() },
        record.issue.as_deref().unwrap_or("（无）"),
        if description.trim().is_empty() { "（无）" } else { description.trim() },
    )
}

fn strip_code_fence(text: &str) -> &str {
    let text = text.trim();
    if !text.starts_with("```") {
        return text;
    }
    let after = text.trim_start_matches("```");
    let after = after.strip_prefix("json").unwrap_or(after);
    after
        .trim_start_matches(['\r', '\n', ' '])
        .strip_suffix("```")
        .unwrap_or(after)
        .trim()
}

fn truncate(text: &str, max: usize) -> String {
    let mut result: String = text.chars().take(max).collect();
    if text.chars().count() > max {
        result.push('…');
    }
    result
}

fn normalize(label: &str, command: &str, reason: &str) -> Option<AiSuggestion> {
    let command = command.trim();
    if command.is_empty() || command.chars().count() > MAX_COMMAND_CHARS {
        return None;
    }
    // 控制字符会破坏写入 zsh 的命令，只保留换行与制表符。
    if command
        .chars()
        .any(|ch| ch.is_control() && !matches!(ch, '\n' | '\r' | '\t'))
    {
        return None;
    }
    let label = truncate(label.trim(), MAX_LABEL_CHARS);
    Some(AiSuggestion {
        label: if label.is_empty() { "命令".to_string() } else { label },
        command: command.to_string(),
        reason: truncate(reason.trim(), MAX_REASON_CHARS),
    })
}

/// 相对目录作为 cd 参数时的安全写法；含空格等字符时用单引号包裹。
fn shell_quote(path: &str) -> String {
    if path.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '/' | '.' | '_' | '-' | '@' | '+')) {
        path.to_string()
    } else {
        format!("'{}'", path.replace('\'', "'\\''"))
    }
}

/// 从 `npm run dev` / `pnpm dev` 之类的命令中取出引用的脚本名。
fn referenced_script(command: &str) -> Option<String> {
    let tokens: Vec<&str> = command.split_whitespace().collect();
    let program = tokens.first()?.to_ascii_lowercase();
    if !matches!(program.as_str(), "npm" | "pnpm" | "yarn" | "bun") {
        return None;
    }
    let rest = &tokens[1..];
    let name = if matches!(rest.first(), Some(&"run") | Some(&"run-script")) {
        rest.get(1)
    } else {
        rest.first().filter(|token| !token.starts_with('-'))
    }?;
    Some(name.trim_matches(['"', '\'']).to_string())
}

/// 模型偶尔会漏掉 cd；在能唯一确定入口目录时做一次确定性补全。
fn relocate_command(command: &str, context: &ProjectContext) -> Option<String> {
    let command = command.trim();
    let lower = command.to_ascii_lowercase();
    if lower.contains("cd ")
        || lower.contains("--prefix")
        || lower.contains("--filter")
        || lower.contains(" --dir")
        || lower.contains(" -c ")
        || lower.contains(" -f ")
    {
        return None;
    }
    let program = lower.split_whitespace().next()?;
    // node 既可能跑子目录脚本也可能跑根目录文件，不自动改写，交给提示词。
    const PACKAGE_COMMANDS: [&str; 11] = [
        "npm", "pnpm", "yarn", "bun", "npx", "vite", "next", "nuxt", "react-scripts", "expo", "tauri",
    ];
    if !PACKAGE_COMMANDS.contains(&program) {
        return None;
    }
    let target = match context.manifests.as_slice() {
        [manifest] if !manifest.directory.is_empty() => manifest,
        manifests if manifests.len() > 1 => {
            // 根目录或多个子目录都能执行同一脚本时不猜，交给提示词与用户判断。
            let script = referenced_script(command)?;
            if manifests
                .iter()
                .any(|manifest| manifest.directory.is_empty() && manifest.scripts.iter().any(|(name, _)| name == &script))
            {
                return None;
            }
            let candidates: Vec<&ManifestContext> = manifests
                .iter()
                .filter(|manifest| {
                    !manifest.directory.is_empty()
                        && manifest.scripts.iter().any(|(name, _)| name == &script)
                })
                .collect();
            if candidates.len() != 1 {
                return None;
            }
            candidates[0]
        }
        _ => return None,
    };
    Some(format!("cd {} && {command}", shell_quote(&target.directory)))
}

pub fn parse_suggestions(content: &str) -> Result<Vec<AiSuggestion>, String> {
    let cleaned = strip_code_fence(content.trim_start_matches('\u{feff}'));
    let slice = if cleaned.starts_with('{') || cleaned.starts_with('[') {
        cleaned
    } else {
        match (cleaned.find('{'), cleaned.rfind('}')) {
            (Some(start), Some(end)) if end > start => &cleaned[start..=end],
            _ => cleaned,
        }
    };
    let parsed: serde_json::Value = serde_json::from_str(slice)
        .map_err(|_| "AI 返回的命令格式无法解析，请重试。".to_string())?;
    let items = parsed
        .get("suggestions")
        .and_then(|value| value.as_array())
        .cloned()
        .or_else(|| parsed.as_array().cloned())
        .ok_or_else(|| "AI 没有返回命令建议，请补充项目描述后重试。".to_string())?;

    let mut suggestions = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in items {
        let label = item.get("label").and_then(|value| value.as_str()).unwrap_or("命令");
        let command = item.get("command").and_then(|value| value.as_str()).unwrap_or("");
        let reason = item.get("reason").and_then(|value| value.as_str()).unwrap_or("");
        if let Some(suggestion) = normalize(label, command, reason) {
            if seen.insert(suggestion.command.clone()) {
                suggestions.push(suggestion);
            }
        }
        if suggestions.len() >= MAX_SUGGESTIONS {
            break;
        }
    }
    if suggestions.is_empty() {
        return Err("AI 没有给出可用的命令，请补充项目描述后重试。".to_string());
    }
    Ok(suggestions)
}

fn status_error(status: u16) -> String {
    match status {
        401 => "DeepSeek API Key 无效，请在设置中更新。".to_string(),
        402 => "DeepSeek 账户余额不足。".to_string(),
        429 => "DeepSeek 请求过于频繁，请稍后重试。".to_string(),
        500..=599 => "DeepSeek 服务暂时不可用，请稍后重试。".to_string(),
        _ => format!("DeepSeek 请求失败（HTTP {status}）。"),
    }
}

/// 调用 DeepSeek 并返回校验后的命令候选；`endpoint` 可被测试替换为本地地址。
pub async fn suggest(
    endpoint: &str,
    api_key: &str,
    model: &str,
    record: &ProjectRecord,
    context: &ProjectContext,
    description: &str,
) -> Result<Vec<AiSuggestion>, String> {
    let body = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt() },
            { "role": "user", "content": user_prompt(record, context, description) },
        ],
        "temperature": 0.2,
        "max_tokens": 800,
        "response_format": { "type": "json_object" },
        "stream": false,
    });
    let client = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(|error| format!("无法初始化网络请求：{error}"))?;
    let response = client
        .post(endpoint)
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "DeepSeek 响应超时，请稍后重试。".to_string()
            } else {
                "无法连接 DeepSeek，请检查网络后重试。".to_string()
            }
        })?;
    let status = response.status();
    let payload = response
        .text()
        .await
        .map_err(|_| "读取 DeepSeek 响应失败。".to_string())?;
    if !status.is_success() {
        return Err(status_error(status.as_u16()));
    }
    let content = serde_json::from_str::<serde_json::Value>(&payload)
        .ok()
        .and_then(|value| {
            value
                .pointer("/choices/0/message/content")
                .and_then(|content| content.as_str())
                .map(str::to_string)
        })
        .ok_or_else(|| "DeepSeek 返回了无法识别的响应。".to_string())?;
    let mut suggestions = parse_suggestions(&content)?;
    for suggestion in &mut suggestions {
        if let Some(command) = relocate_command(&suggestion.command, context) {
            suggestion.command = command;
        }
    }
    let mut seen = std::collections::HashSet::new();
    suggestions.retain(|suggestion| seen.insert(suggestion.command.clone()));
    Ok(suggestions)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;

    fn record() -> ProjectRecord {
        ProjectRecord {
            id: "project-1".to_string(),
            name: "示例项目".to_string(),
            path: "/tmp/example".to_string(),
            kind: "Web".to_string(),
            command: String::new(),
            package_manager: "pnpm".to_string(),
            runnable: false,
            manual: true,
            issue: Some("缺少 package.json，需要手动配置启动命令".to_string()),
            updated: String::new(),
        }
    }

    /// 单次请求的本地 HTTP 服务，返回固定状态码与响应体。
    fn mock_server(status: u16, body: String) -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else { return };
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 2048];
            while let Ok(read) = stream.read(&mut chunk) {
                if read == 0 {
                    break;
                }
                buffer.extend_from_slice(&chunk[..read]);
                let Some(position) = buffer.windows(4).position(|window| window == b"\r\n\r\n") else {
                    continue;
                };
                let header_end = position + 4;
                let headers = String::from_utf8_lossy(&buffer[..header_end]).to_string();
                let length = headers
                    .lines()
                    .find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("content-length")
                            .then(|| value.trim().parse::<usize>().ok())
                            .flatten()
                    })
                    .unwrap_or(0);
                while buffer.len() < header_end + length {
                    match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(read) => buffer.extend_from_slice(&chunk[..read]),
                    }
                }
                let request_body = String::from_utf8_lossy(&buffer[header_end..]).to_string();
                let _ = sender.send(format!("{headers}{request_body}"));
                break;
            }
            let response = format!(
                "HTTP/1.1 {status} Status\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.as_bytes().len()
            );
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
        });
        (format!("http://{address}/chat/completions"), receiver)
    }

    #[test]
    fn context_skips_noise_and_reads_manifest() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules/react")).unwrap();
        fs::write(dir.path().join("pnpm-lock.yaml"), "").unwrap();
        fs::write(dir.path().join(".DS_Store"), "").unwrap();
        fs::write(
            dir.path().join("package.json"),
            r#"{"packageManager":"pnpm@9.15.0","scripts":{"build":"vite build","dev":"vite --port 4100","start":"node server.js"},"dependencies":{"react":"19"},"devDependencies":{"vite":"7"}}"#,
        )
        .unwrap();

        let context = collect_context(dir.path());
        assert!(context.files.contains(&"src/".to_string()));
        assert!(context.files.contains(&"package.json".to_string()));
        assert!(!context.files.iter().any(|file| file.starts_with("node_modules")));
        assert!(!context.files.contains(&".DS_Store".to_string()));
        assert_eq!(context.manifests.len(), 1);
        let manifest = &context.manifests[0];
        assert_eq!(manifest.directory, "");
        assert_eq!(manifest.package_manager.as_deref(), Some("pnpm"));
        assert_eq!(manifest.scripts[0].0, "dev");
        assert_eq!(manifest.scripts[1].0, "start");
        assert!(manifest.dependencies.contains(&"react".to_string()));
        assert!(manifest.dependencies.contains(&"vite".to_string()));
    }

    #[test]
    fn context_finds_nested_manifest_and_prompt_requires_cd() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("apps/web/src")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules/react")).unwrap();
        fs::write(dir.path().join("pnpm-lock.yaml"), "").unwrap();
        fs::write(
            dir.path().join("apps/web/package.json"),
            r#"{"name":"web","scripts":{"build":"vite build","dev":"vite --port 4100"},"dependencies":{"react":"19"}}"#,
        )
        .unwrap();

        let context = collect_context(dir.path());
        assert_eq!(context.manifests.len(), 1);
        let manifest = &context.manifests[0];
        assert_eq!(manifest.directory, "apps/web");
        assert_eq!(manifest.name, "web");
        // 子目录没有锁文件时沿用根目录的包管理器。
        assert_eq!(manifest.package_manager.as_deref(), Some("pnpm"));
        assert_eq!(manifest.scripts[0].0, "dev");

        let prompt = user_prompt(&record(), &context, "");
        assert!(prompt.contains("apps/web"));
        assert!(prompt.contains("dev：vite --port 4100"));
        assert!(system_prompt().contains("cd 相对子目录"));
        assert!(!system_prompt().contains("不要使用 cd"));
    }

    #[test]
    fn prefixes_nested_manifest_when_model_omits_cd() {
        let nested = ProjectContext {
            manifests: vec![ManifestContext { directory: "apps/web".to_string(), ..Default::default() }],
            ..Default::default()
        };
        assert_eq!(relocate_command("pnpm dev", &nested).as_deref(), Some("cd apps/web && pnpm dev"));
        assert_eq!(relocate_command("cd apps/web && pnpm dev", &nested), None);
        assert_eq!(relocate_command("pnpm --filter web dev", &nested), None);
        assert_eq!(relocate_command("open http://localhost:4100", &nested), None);

        let root = ProjectContext {
            manifests: vec![ManifestContext {
                scripts: vec![("dev".to_string(), "vite".to_string())],
                ..Default::default()
            }],
            ..Default::default()
        };
        assert_eq!(relocate_command("pnpm dev", &root), None);

        let ambiguous = ProjectContext {
            manifests: vec![
                ManifestContext {
                    directory: "apps/web".to_string(),
                    scripts: vec![("dev".to_string(), "vite".to_string())],
                    ..Default::default()
                },
                ManifestContext {
                    directory: "apps/api".to_string(),
                    scripts: vec![("dev".to_string(), "vite".to_string())],
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        assert_eq!(relocate_command("pnpm dev", &ambiguous), None);

        // 根目录清单没有 dev、只有 apps/web 有时，补 cd 是确定的。
        let root_without_dev = ProjectContext {
            manifests: vec![
                ManifestContext {
                    scripts: vec![("build".to_string(), "vite build".to_string())],
                    ..Default::default()
                },
                ManifestContext {
                    directory: "apps/web".to_string(),
                    scripts: vec![("dev".to_string(), "vite".to_string())],
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        assert_eq!(
            relocate_command("pnpm dev", &root_without_dev).as_deref(),
            Some("cd apps/web && pnpm dev")
        );
        assert_eq!(relocate_command("open http://localhost:4100", &root_without_dev), None);

        let spaced = ProjectContext {
            manifests: vec![ManifestContext { directory: "apps/my web".to_string(), ..Default::default() }],
            ..Default::default()
        };
        assert_eq!(
            relocate_command("pnpm dev", &spaced).as_deref(),
            Some("cd 'apps/my web' && pnpm dev")
        );
    }

    #[test]
    fn parses_fenced_json_and_deduplicates() {
        let content = "```json\n{\"suggestions\":[\
            {\"label\":\"开发启动\",\"command\":\"pnpm dev\",\"reason\":\"dev 脚本\"},\
            {\"label\":\"重复\",\"command\":\"pnpm dev\",\"reason\":\"重复项\"},\
            {\"label\":\"构建\",\"command\":\"pnpm build\",\"reason\":\"build 脚本\"},\
            {\"label\":\"测试\",\"command\":\"pnpm test\",\"reason\":\"test 脚本\"},\
            {\"label\":\"多余\",\"command\":\"pnpm lint\",\"reason\":\"超出上限\"}]}\n```";
        let suggestions = parse_suggestions(content).unwrap();
        assert_eq!(suggestions.len(), 3);
        assert_eq!(suggestions[0].command, "pnpm dev");
        assert_eq!(suggestions[2].command, "pnpm test");
    }

    #[test]
    fn parses_top_level_array() {
        let suggestions = parse_suggestions(
            "[{\"label\":\"启动\",\"command\":\"npm start\",\"reason\":\"start 脚本\"}]",
        )
        .unwrap();
        assert_eq!(suggestions[0].command, "npm start");
    }

    #[test]
    fn rejects_unusable_suggestions() {
        assert!(parse_suggestions("抱歉，我无法给出建议。").is_err());
        assert!(parse_suggestions("{\"suggestions\":[]}").is_err());
        assert!(parse_suggestions("{\"suggestions\":[{\"label\":\"空\",\"command\":\"   \"}]}").is_err());
        let long = "x".repeat(MAX_COMMAND_CHARS + 1);
        let payload = json!({ "suggestions": [{ "label": "过长", "command": long }] }).to_string();
        assert!(parse_suggestions(&payload).is_err());
    }

    #[test]
    fn prompt_carries_project_clues_and_description() {
        let context = ProjectContext {
            folder: "example".to_string(),
            files: vec!["src/".to_string(), "package.json".to_string()],
            manifests: vec![ManifestContext {
                directory: String::new(),
                name: "example".to_string(),
                scripts: vec![("dev".to_string(), "vite".to_string())],
                package_manager: Some("pnpm".to_string()),
                dependencies: vec!["react".to_string()],
            }],
        };
        let prompt = user_prompt(&record(), &context, "端口固定 4100");
        assert!(prompt.contains("示例项目"));
        assert!(prompt.contains("端口固定 4100"));
        assert!(prompt.contains("dev：vite"));
        assert!(prompt.contains("依赖：react"));
        assert!(prompt.contains("pnpm"));
        assert!(system_prompt().contains("json"), "DeepSeek 的 JSON 模式要求提示词包含 json 关键字");
    }

    #[test]
    fn posts_openai_compatible_request_and_parses_choices() {
        let content = "{\"suggestions\":[{\"label\":\"开发启动\",\"command\":\"pnpm dev\",\"reason\":\"dev 脚本\"}]}";
        let body = json!({ "choices": [{ "message": { "content": content } }] }).to_string();
        let (endpoint, requests) = mock_server(200, body);
        let suggestions = tauri::async_runtime::block_on(suggest(
            &endpoint,
            "sk-test-key",
            DEFAULT_MODEL,
            &record(),
            &ProjectContext::default(),
            "需要一条启动命令",
        ))
        .unwrap();
        assert_eq!(suggestions[0].command, "pnpm dev");
        let request = requests.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(request.contains("Bearer sk-test-key"));
        assert!(request.contains("\"model\":\"deepseek-chat\""));
        assert!(request.contains("\"response_format\""));
        assert!(request.contains("需要一条启动命令"));
        assert!(!request.contains("抱歉"));
    }

    #[test]
    fn wraps_subdirectory_command_when_completion_omits_cd() {
        let content = "{\"suggestions\":[{\"label\":\"开发启动\",\"command\":\"pnpm dev\",\"reason\":\"dev 脚本\"}]}";
        let body = json!({ "choices": [{ "message": { "content": content } }] }).to_string();
        let (endpoint, _) = mock_server(200, body);
        let context = ProjectContext {
            manifests: vec![ManifestContext { directory: "frontend".to_string(), ..Default::default() }],
            ..Default::default()
        };
        let suggestions = tauri::async_runtime::block_on(suggest(
            &endpoint,
            "sk-test-key",
            DEFAULT_MODEL,
            &record(),
            &context,
            "",
        ))
        .unwrap();
        assert_eq!(suggestions[0].command, "cd frontend && pnpm dev");
    }

    #[test]
    fn maps_auth_failure_to_actionable_message() {
        let (endpoint, _) = mock_server(401, "{\"error\":\"invalid key\"}".to_string());
        let error = tauri::async_runtime::block_on(suggest(
            &endpoint,
            "sk-bad",
            DEFAULT_MODEL,
            &record(),
            &ProjectContext::default(),
            "",
        ))
        .unwrap_err();
        assert!(error.contains("API Key 无效"), "实际错误：{error}");
    }
}
