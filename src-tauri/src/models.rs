use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRecord {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: String,
    pub command: String,
    pub package_manager: String,
    pub runnable: bool,
    pub manual: bool,
    pub issue: Option<String>,
    pub updated: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDto {
    pub id: String,
    pub name: String,
    pub folder_name: String,
    pub custom_name: Option<String>,
    pub path: String,
    pub kind: String,
    pub initials: String,
    pub tone: String,
    pub command: String,
    pub package_manager: String,
    pub status: String,
    pub runnable: bool,
    pub manual: bool,
    pub issue: Option<String>,
    pub port: Option<u16>,
    pub updated: String,
    pub pinned: bool,
    pub quick_commands: Vec<QuickCommand>,
}

impl ProjectRecord {
    pub fn into_dto(self, status: String, port: Option<u16>) -> ProjectDto {
        let initials = if self.name.is_ascii() {
            self.name.split(|c: char| c == ' ' || c == '-' || c == '_')
                .filter(|part| !part.is_empty())
                .take(2)
                .filter_map(|part| part.chars().next())
                .collect::<String>()
                .to_uppercase()
        } else {
            self.kind.chars().take(2).collect()
        };
        let initials = if initials.is_empty() { "PR".to_string() } else { initials };
        let tone = match self.kind.as_str() {
            "Web" => "mint",
            "API" => "blue",
            "H5" => "amber",
            "RN" => "violet",
            "小程序" => "rose",
            _ => "slate",
        }.to_string();
        ProjectDto {
            folder_name: crate::db::project_folder_name(&self.path),
            custom_name: None,
            id: self.id,
            name: self.name,
            path: self.path,
            kind: self.kind,
            initials,
            tone,
            command: self.command,
            package_manager: self.package_manager,
            status,
            runnable: self.runnable,
            manual: self.manual,
            issue: self.issue,
            port,
            updated: self.updated,
            pinned: false,
            quick_commands: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptEntry {
    pub name: String,
    pub command: String,
    pub run_command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuickCommand {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapDto {
    pub projects: Vec<ProjectDto>,
    pub scan_roots: Vec<String>,
    pub data_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub time: String,
    pub text: String,
    pub tone: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessLogEvent {
    pub project_id: String,
    pub time: String,
    pub text: String,
    pub tone: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardItemDto {
    pub id: String,
    pub kind: String,
    pub content: String,
    pub source: String,
    pub time: String,
    pub pinned: bool,
    pub meta: Option<String>,
    pub path: Option<String>,
    pub image_path: Option<String>,
    pub dedup_key: String,
    pub created: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IgnoredProjectDto {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessStateEvent {
    pub project_id: String,
    pub status: String,
    pub port: Option<u16>,
    pub exit_code: Option<i32>,
}
