mod schedule;
#[cfg(target_os = "macos")]
mod notification;

use crate::AppState;
use chrono::{DateTime, Local};
use rusqlite::{params, Connection, OptionalExtension};
use schedule::Schedule;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
#[cfg(not(target_os = "macos"))]
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReminderDraft {
    title: String,
    description: String,
    enabled: bool,
    schedule: Schedule,
    #[serde(default)]
    delivery: Delivery,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reminder {
    id: String,
    #[serde(flatten)]
    draft: ReminderDraft,
    next_at: Option<i64>,
}

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Delivery {
    #[default]
    Both,
    System,
    Popup,
}

impl Delivery {
    fn popup(self) -> bool { !matches!(self, Self::System) }
    fn system(self) -> bool { !matches!(self, Self::Popup) }
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum NotificationStatus {
    Enabled,
    NotDetermined,
    Denied,
    Unavailable,
}

struct Popup {
    reminder_id: Option<String>,
    title: String,
    body: String,
    play_sound: bool,
}

#[derive(Default)]
struct PopupQueue {
    active: bool,
    pending: VecDeque<Popup>,
}

#[derive(Default)]
pub(crate) struct AlertState(Mutex<PopupQueue>);

struct SchedulerWake(mpsc::SyncSender<()>);

fn wake_scheduler(app: &AppHandle) {
    // One pending signal is enough; the worker always reloads the latest state.
    let _ = app.state::<SchedulerWake>().0.try_send(());
}


#[cfg(target_os = "macos")]
pub(crate) fn init_notifications(app: AppHandle) {
    notification::init(app);
}

pub(crate) fn init(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS reminders (
            id TEXT PRIMARY KEY,
            config TEXT NOT NULL,
            next_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(next_at) WHERE next_at IS NOT NULL;",
    )
    .map_err(db_error)
}

fn db_error(error: rusqlite::Error) -> String {
    format!("无法读取或保存提醒：{error}")
}

fn decode(row: (String, String, Option<i64>)) -> Result<Reminder, String> {
    Ok(Reminder {
        id: row.0,
        draft: serde_json::from_str(&row.1).map_err(|error| format!("提醒数据无效：{error}"))?,
        next_at: row.2,
    })
}

fn read_all(conn: &Connection) -> Result<Vec<Reminder>, String> {
    let mut stmt = conn
        .prepare("SELECT id, config, next_at FROM reminders ORDER BY next_at IS NULL, next_at, rowid")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .map_err(db_error)?;
    rows.map(|row| decode(row.map_err(db_error)?)).collect()
}

#[tauri::command]
pub(crate) fn get_reminders(state: tauri::State<'_, AppState>) -> Result<Vec<Reminder>, String> {
    read_all(&state.db.lock().unwrap())
}

#[tauri::command]
pub(crate) fn preview_reminder(schedule: Schedule) -> Result<Option<i64>, String> {
    schedule.next_after(Local::now())
}

fn read_one(conn: &Connection, id: &str) -> Result<Reminder, String> {
    let row = conn.query_row(
        "SELECT id, config, next_at FROM reminders WHERE id = ?1",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional().map_err(db_error)?.ok_or("这条提醒已不存在")?;
    decode(row)
}

#[tauri::command]
pub(crate) fn save_reminder(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: Option<String>,
    draft: ReminderDraft,
) -> Result<Vec<Reminder>, String> {
    let conn = state.db.lock().unwrap();
    let cancel_popup = !draft.enabled || !draft.delivery.popup();
    save(&conn, id.clone(), draft, Local::now())?;
    if let Some(id) = id.filter(|_| cancel_popup) {
        discard_popup(&app, &id);
    }
    let items = read_all(&conn)?;
    drop(conn);
    wake_scheduler(&app);
    let _ = app.emit("reminders-changed", ());
    Ok(items)
}

fn save(conn: &Connection, id: Option<String>, mut draft: ReminderDraft, now: DateTime<Local>) -> Result<(), String> {
    draft.title = draft.title.trim().to_owned();
    draft.description = draft.description.trim().to_owned();
    if draft.title.is_empty() || draft.title.chars().count() > 80 {
        return Err("标题需填写 1 到 80 个字符".into());
    }
    if draft.description.chars().count() > 500 {
        return Err("描述不能超过 500 个字符".into());
    }
    let old = id.as_deref().map(|id| read_one(conn, id)).transpose()?;
    let computed = draft.schedule.next_after(now)?;
    let next_at = if !draft.enabled {
        None
    } else if let Some(old) = old.as_ref().filter(|old| {
        old.draft.enabled && old.draft.schedule == draft.schedule
    }) {
        old.next_at
    } else {
        Some(computed.ok_or("请选择未来的提醒时间")?)
    };
    let id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let config = serde_json::to_string(&draft).map_err(|error| error.to_string())?;
    conn.execute(
        "INSERT INTO reminders (id, config, next_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET config = excluded.config, next_at = excluded.next_at",
        params![id, config, next_at],
    )
    .map_err(db_error)?;
    Ok(())
}

#[tauri::command]
pub(crate) fn delete_reminder(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Vec<Reminder>, String> {
    let conn = state.db.lock().unwrap();
    conn.execute("DELETE FROM reminders WHERE id = ?1", [&id])
        .map_err(db_error)?;
    discard_popup(&app, &id);
    let items = read_all(&conn)?;
    drop(conn);
    wake_scheduler(&app);
    let _ = app.emit("reminders-changed", ());
    Ok(items)
}

// Claim and advance in one transaction. After sleep/restart, deliver one alert per
// overdue reminder and skip the backlog of repeated occurrences.
fn claim_due(conn: &mut Connection, now: DateTime<Local>) -> Result<Option<Reminder>, String> {
    let tx = conn.transaction().map_err(db_error)?;
    let row = tx
        .query_row(
            "SELECT id, config, next_at FROM reminders WHERE next_at <= ?1 ORDER BY next_at, rowid LIMIT 1",
            [now.timestamp()],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(db_error)?;
    let Some(row) = row else { return Ok(None) };
    let reminder = decode(row)?;
    let next = reminder.draft.schedule.next_after(now)?;
    tx.execute("UPDATE reminders SET next_at = ?1 WHERE id = ?2", params![next, reminder.id])
        .map_err(db_error)?;
    tx.commit().map_err(db_error)?;
    Ok(Some(reminder))
}

#[cfg(target_os = "macos")]
fn show_alert(app: &AppHandle, popup: Popup) -> Result<(), String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSAlert, NSAlertStyle, NSApplication, NSSound, NSModalPanelWindowLevel};
    use objc2_foundation::NSString;

    let handle = app.clone();
    app.run_on_main_thread(move || {
        let mtm = MainThreadMarker::new().expect("reminder runs on the main thread");
        let alert = NSAlert::new(mtm);
        alert.setAlertStyle(NSAlertStyle::Warning);
        alert.setMessageText(&NSString::from_str(&popup.title));
        alert.setInformativeText(&NSString::from_str(&popup.body));
        alert.addButtonWithTitle(&NSString::from_str("知道了"));

        // Bring the alert itself forward even when the main window is hidden.
        let window = alert.window();
        window.setLevel(NSModalPanelWindowLevel);
        window.orderFrontRegardless();
        #[allow(deprecated)]
        NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
        let sound = popup.play_sound.then(|| NSSound::soundNamed(&NSString::from_str("Glass"))).flatten();
        if let Some(sound) = &sound {
            sound.play();
        }
        alert.runModal();
        window.orderOut(None);
        finish_popup(&handle);
    }).map_err(|error| {
        finish_popup(app);
        format!("无法显示提醒：{error}")
    })
}

#[cfg(not(target_os = "macos"))]
fn show_alert(app: &AppHandle, popup: Popup) -> Result<(), String> {
    let handle = app.clone();
    app.dialog()
        .message(popup.body)
        .title(popup.title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCustom("知道了".into()))
        .show(move |_| finish_popup(&handle));
    Ok(())
}

fn finish_popup(app: &AppHandle) {
    app.state::<AlertState>().0.lock().unwrap().active = false;
    wake_scheduler(app);
}

fn discard_popup(app: &AppHandle, id: &str) {
    app.state::<AlertState>().0.lock().unwrap().pending
        .retain(|popup| popup.reminder_id.as_deref() != Some(id));
}

fn enqueue_popup(app: &AppHandle, popup: Popup) {
    let state = app.state::<AlertState>();
    let mut queue = state.0.lock().unwrap();
    if let Some(existing) = queue.pending.iter_mut()
        .find(|pending| popup.reminder_id.is_some() && pending.reminder_id == popup.reminder_id)
    {
        *existing = popup;
    } else {
        queue.pending.push_back(popup);
    }
}

fn present_pending_popup(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AlertState>();
    let popup = {
        let mut queue = state.0.lock().unwrap();
        if queue.active {
            return Ok(());
        }
        let Some(popup) = queue.pending.pop_front() else { return Ok(()) };
        queue.active = true;
        popup
    };
    show_alert(app, popup)
}

#[tauri::command]
pub(crate) async fn reminder_notification_status(request: bool) -> Result<NotificationStatus, String> {
    #[cfg(target_os = "macos")]
    return notification::status(request).await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = request;
        Ok(NotificationStatus::Unavailable)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReminderTest {
    notification_error: Option<String>,
}

#[tauri::command]
pub(crate) async fn test_reminder(app: AppHandle, id: String) -> Result<ReminderTest, String> {
    let reminder = read_one(&app.state::<AppState>().db.lock().unwrap(), &id)?;
    let draft = reminder.draft;
    let mut notification_error = None;
    if draft.delivery.system() {
        let result = async {
            match reminder_notification_status(true).await? {
                NotificationStatus::Enabled => send_notification(&draft, "测试提醒").await,
                NotificationStatus::Unavailable => Err("请打开打包后的 Dockyard.app 测试系统通知".into()),
                _ => Err("请在 macOS 系统设置 → 通知 → Dockyard 中允许通知".into()),
            }
        }.await;
        notification_error = result.err();
    }
    if draft.delivery.popup() {
        let note = notification_error.as_deref()
            .map(|error| format!("测试提醒 · {error}"))
            .unwrap_or_else(|| "测试提醒".into());
        enqueue_popup(&app, popup_for(&draft, None, &note, !draft.delivery.system() || notification_error.is_some()));
        present_pending_popup(&app)?;
    }
    Ok(ReminderTest { notification_error })
}

fn popup_for(draft: &ReminderDraft, reminder_id: Option<String>, note: &str, play_sound: bool) -> Popup {
    let body = if draft.description.is_empty() {
        note.to_owned()
    } else {
        format!("{}\n\n{note}", draft.description)
    };
    Popup { reminder_id, title: format!("Dockyard · {}", draft.title), body, play_sound }
}

async fn send_notification(draft: &ReminderDraft, note: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return notification::send(&draft.title, note, &draft.description).await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (draft, note);
        Err("当前系统不支持 Dockyard 系统通知".into())
    }
}

fn next_check_delay(conn: &Connection, now_ms: i64) -> Result<Option<Duration>, String> {
    #[derive(Deserialize)]
    struct PendingConfig {
        schedule: Schedule,
    }
    let mut stmt = conn.prepare(
        "SELECT config, next_at FROM reminders WHERE next_at IS NOT NULL ORDER BY next_at",
    ).map_err(db_error)?;
    let mut rows = stmt.query([]).map_err(db_error)?;
    let mut delay = None::<Duration>;
    while let Some(row) = rows.next().map_err(db_error)? {
        let next_at: i64 = row.get(1).map_err(db_error)?;
        let config: String = row.get(0).map_err(db_error)?;
        let PendingConfig { schedule } = serde_json::from_str(&config)
            .map_err(|error| format!("提醒数据无效：{error}"))?;
        let until_due = Duration::from_millis(next_at.saturating_mul(1000).saturating_sub(now_ms).max(0) as u64);
        let check = schedule.polling_seconds().map_or(until_due, |seconds| until_due.min(Duration::from_secs(seconds)));
        let shortest = delay.map_or(check, |current| current.min(check));
        delay = Some(shortest);
        // Rows are ordered by due time, and the shortest supported recurrence is one minute.
        if shortest <= Duration::from_secs(60) {
            break;
        }
    }
    Ok(delay)
}

#[cfg(target_os = "macos")]
fn observe_system_wake(app: &AppHandle) {
    use block2::RcBlock;
    use objc2_app_kit::{NSWorkspace, NSWorkspaceDidWakeNotification};
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSSystemClockDidChangeNotification};
    use std::ptr::NonNull;

    for (center, name) in [
        (NSWorkspace::sharedWorkspace().notificationCenter(), unsafe { NSWorkspaceDidWakeNotification }),
        (NSNotificationCenter::defaultCenter(), unsafe { NSSystemClockDidChangeNotification }),
    ] {
        let app = app.clone();
        let callback = RcBlock::new(move |_: NonNull<NSNotification>| wake_scheduler(&app));
        // The centers retain their observers for the application's lifetime.
        unsafe { center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &callback) };
    }
}

pub(crate) fn start(app: AppHandle) {
    let (signal, wake) = mpsc::sync_channel(1);
    app.manage(SchedulerWake(signal));
    #[cfg(target_os = "macos")]
    observe_system_wake(&app);

    std::thread::spawn(move || {
        // Give AppKit time to finish launching before presenting overdue alerts.
        std::thread::sleep(Duration::from_secs(2));
        loop {
            let mut changed = false;
            let mut claim_failed = false;
            loop {
                let due = {
                    let app_state = app.state::<AppState>();
                    let mut conn = app_state.db.lock().unwrap();
                    let due = claim_due(&mut conn, Local::now());
                    if let Ok(Some(reminder)) = &due {
                        if !reminder.draft.delivery.system() {
                            enqueue_popup(&app, popup_for(
                                &reminder.draft, Some(reminder.id.clone()), &scheduled_note(reminder.next_at), true,
                            ));
                        }
                    }
                    due
                };
                match due {
                    Ok(Some(reminder)) => {
                        changed = true;
                        if reminder.draft.delivery.system() {
                            let app = app.clone();
                            tauri::async_runtime::spawn(async move {
                                // Check permission without prompting, and avoid playing two sounds in both mode.
                                let note = scheduled_note(reminder.next_at);
                                let system_sent = match reminder_notification_status(false).await {
                                    Ok(NotificationStatus::Enabled) => match send_notification(&reminder.draft, &note).await {
                                        Ok(()) => true,
                                        Err(error) => { eprintln!("发送系统提醒失败：{error}"); false }
                                    },
                                    _ => false,
                                };
                                if reminder.draft.delivery.popup() {
                                    {
                                        let app_state = app.state::<AppState>();
                                        let conn = app_state.db.lock().unwrap();
                                        if let Ok(current) = read_one(&conn, &reminder.id) {
                                            if current.draft.enabled && current.draft.delivery.popup() {
                                                enqueue_popup(&app, popup_for(
                                                    &current.draft, Some(reminder.id), &note, !system_sent,
                                                ));
                                            }
                                        }
                                    }
                                    if let Err(error) = present_pending_popup(&app) {
                                        eprintln!("{error}");
                                    }
                                }
                            });
                        }
                    }
                    Ok(None) => break,
                    Err(error) => { eprintln!("{error}"); claim_failed = true; break; }
                }
            }
            if changed {
                let _ = app.emit("reminders-changed", ());
            }
            if let Err(error) = present_pending_popup(&app) {
                eprintln!("{error}");
            }
            let delay = if claim_failed {
                Ok(Some(Duration::from_secs(60)))
            } else {
                let state = app.state::<AppState>();
                let conn = state.db.lock().unwrap();
                next_check_delay(&conn, Local::now().timestamp_millis())
            };
            let delay = delay.unwrap_or_else(|error| {
                eprintln!("{error}");
                Some(Duration::from_secs(60))
            });
            match delay {
                Some(delay) => {
                    if matches!(wake.recv_timeout(delay), Err(mpsc::RecvTimeoutError::Disconnected)) {
                        break;
                    }
                }
                None => {
                    if wake.recv().is_err() {
                        break;
                    }
                }
            }
        }
    });
}

fn scheduled_note(at: Option<i64>) -> String {
    at.and_then(|at| DateTime::from_timestamp(at, 0))
        .map(|at| format!("计划时间：{}", at.with_timezone(&Local).format("%Y-%m-%d %H:%M")))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDateTime;

    fn at(value: &str) -> DateTime<Local> {
        NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M")
            .unwrap()
            .and_utc()
            .with_timezone(&Local)
    }

    #[test]
    fn scheduler_uses_shortest_enabled_interval_but_never_sleeps_past_a_due_time() {
        let conn = Connection::open_in_memory().unwrap();
        init(&conn).unwrap();
        let now = at("2026-10-01 08:00").timestamp_millis() + 250;
        let insert = |id: &str, schedule: Schedule, due_in: Option<i64>| {
            let config = serde_json::to_string(&ReminderDraft {
                title: id.into(),
                description: String::new(),
                enabled: due_in.is_some(),
                schedule,
                delivery: Delivery::Popup,
            }).unwrap();
            conn.execute(
                "INSERT INTO reminders VALUES (?1, ?2, ?3)",
                params![id, config, due_in.map(|seconds| now / 1000 + seconds)],
            ).unwrap();
        };
        let delay = || next_check_delay(&conn, now).unwrap();
        let minutes = |minutes| Schedule::Minutely { start: "2026-10-01T09:00".into(), minutes };
        let once = || Schedule::Once { start: "2026-10-01T09:00".into() };

        assert_eq!(delay(), None);
        insert("paused", minutes(1), None);
        insert("completed", once(), None);
        assert_eq!(delay(), None);

        insert("daily", Schedule::Daily { time: "09:00".into() }, Some(8000));
        insert("monthly", Schedule::Monthly { time: "09:00".into(), edge: schedule::MonthEdge::Last }, Some(20_000));
        assert_eq!(delay(), Some(Duration::from_secs(3600)));

        insert("five", minutes(5), Some(7900));
        insert("one", minutes(1), Some(7800));
        assert_eq!(delay(), Some(Duration::from_secs(60)));
        conn.execute("UPDATE reminders SET next_at = NULL WHERE id = 'one'", []).unwrap();
        assert_eq!(delay(), Some(Duration::from_secs(300)));

        insert("near", once(), Some(12));
        assert_eq!(delay(), Some(Duration::from_millis(11_750)));
        conn.execute("DELETE FROM reminders WHERE id != 'near'", []).unwrap();
        assert_eq!(delay(), Some(Duration::from_millis(11_750)));
        conn.execute("UPDATE reminders SET next_at = next_at + 7200", []).unwrap();
        assert_eq!(delay(), Some(Duration::from_millis(7_211_750)));
    }

    #[test]
    fn persisted_hourly_reminder_claims_once_after_restart_and_keeps_its_cadence() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("reminders.db");
        let start = at("2026-10-01 08:30");
        let conn = Connection::open(&path).unwrap();
        init(&conn).unwrap();
        save(
            &conn,
            None,
            ReminderDraft {
                title: "定时检查".into(),
                description: "任务详情".into(),
                enabled: true,
                delivery: Delivery::Both,
                schedule: Schedule::Hourly {
                    start: start.format("%Y-%m-%dT%H:%M").to_string(),
                    hours: 2,
                },
            },
            at("2026-10-01 08:00"),
        ).unwrap();
        drop(conn);

        let mut conn = Connection::open(path).unwrap();
        init(&conn).unwrap();
        let wake = at("2026-10-01 14:50");
        let due = claim_due(&mut conn, wake).unwrap().unwrap();
        assert_eq!(due.next_at, Some(start.timestamp()));
        assert_eq!(due.draft.description, "任务详情");
        assert!(claim_due(&mut conn, wake).unwrap().is_none());
        assert_eq!(read_all(&conn).unwrap()[0].next_at, Some(at("2026-10-01 16:30").timestamp()));
    }

    #[test]
    fn paused_one_time_reminder_does_not_fire_and_completed_one_stays_completed() {
        let mut conn = Connection::open_in_memory().unwrap();
        init(&conn).unwrap();
        let start = at("2026-10-01 08:30");
        let before = at("2026-10-01 08:00");
        let draft = |enabled| ReminderDraft {
            title: "一次提醒".into(),
            description: String::new(),
            enabled,
            delivery: Delivery::Both,
            schedule: Schedule::Once { start: start.format("%Y-%m-%dT%H:%M").to_string() },
        };
        save(&conn, None, draft(false), before).unwrap();
        let id = read_all(&conn).unwrap().pop().unwrap().id;
        assert!(claim_due(&mut conn, start).unwrap().is_none());
        save(&conn, Some(id.clone()), draft(true), before).unwrap();
        assert!(claim_due(&mut conn, start).unwrap().is_some());
        assert!(claim_due(&mut conn, start).unwrap().is_none());
        save(&conn, Some(id), draft(true), start).unwrap();
        assert!(read_all(&conn).unwrap()[0].next_at.is_none());
    }
}
