use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2::{define_class, AnyThread, DefinedClass};
use objc2_foundation::{NSBundle, NSError, NSObject, NSObjectProtocol, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationDefaultActionIdentifier, UNNotificationPresentationOptions, UNNotificationRequest,
    UNNotificationResponse, UNNotificationSettings,
    UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use std::cell::OnceCell;
use std::ptr::NonNull;
use tauri::{async_runtime::channel, AppHandle};
use uuid::Uuid;

use super::NotificationStatus;

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "DockyardReminderNotificationDelegate"]
    #[ivars = AppHandle]
    struct NotificationDelegate;

    unsafe impl NSObjectProtocol for NotificationDelegate {}

    unsafe impl UNUserNotificationCenterDelegate for NotificationDelegate {
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            completion: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            completion.call((
                UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,
            ));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn respond(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion: &DynBlock<dyn Fn()>,
        ) {
            if *response.actionIdentifier() == *unsafe { UNNotificationDefaultActionIdentifier } {
                let app = self.ivars().clone();
                let window_app = app.clone();
                if let Err(error) = app.run_on_main_thread(move || {
                    if let Err(error) = crate::show_main_window(window_app, Some("reminders".into())) {
                        eprintln!("打开通知提醒失败：{error}");
                    }
                }) {
                    eprintln!("打开通知提醒失败：{error}");
                }
            }
            completion.call(());
        }
    }
);

thread_local! {
    // UNUserNotificationCenter retains its delegate weakly.
    static DELEGATE: OnceCell<Retained<NotificationDelegate>> = const { OnceCell::new() };
}

fn center() -> Option<Retained<UNUserNotificationCenter>> {
    // The raw cargo/tauri dev binary has no bundle identity. macOS can raise an
    // Objective-C exception if its notification center is used in that process.
    NSBundle::mainBundle().bundleIdentifier()?;
    Some(UNUserNotificationCenter::currentNotificationCenter())
}

pub(super) fn init(app: AppHandle) {
    if let Some(center) = center() {
        DELEGATE.with(|cell| {
            let delegate = cell.get_or_init(|| {
                let delegate = NotificationDelegate::alloc().set_ivars(app);
                // NSObject's initializer completes the allocation after setting the Rust ivars.
                unsafe { objc2::msg_send![super(delegate), init] }
            });
            center.setDelegate(Some(ProtocolObject::from_ref(&**delegate)));
        });
    }
}

pub(super) async fn status(request: bool) -> Result<NotificationStatus, String> {
    let (tx, mut rx) = channel(1);
    {
        let Some(center) = center() else { return Ok(NotificationStatus::Unavailable) };
        center.getNotificationSettingsWithCompletionHandler(&RcBlock::new(
            move |settings: NonNull<UNNotificationSettings>| {
                // Settings is non-null and owned by macOS for this callback.
                let authorization = unsafe { settings.as_ref() }.authorizationStatus();
                let _ = tx.try_send(authorization);
            },
        ));
    }
    match rx.recv().await.ok_or("无法读取 macOS 通知权限")? {
        UNAuthorizationStatus::NotDetermined if request => {
            let (tx, mut rx) = channel(1);
            center().ok_or("系统通知不可用")?.requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
                &RcBlock::new(move |granted: objc2::runtime::Bool, error: *mut NSError| {
                    let result = match error_message(error) {
                        Some(error) => Err(error),
                        None if granted.as_bool() => Ok(NotificationStatus::Enabled),
                        None => Ok(NotificationStatus::Denied),
                    };
                    let _ = tx.try_send(result);
                }),
            );
            rx.recv().await.ok_or("无法请求 macOS 通知权限")?
        }
        UNAuthorizationStatus::NotDetermined => Ok(NotificationStatus::NotDetermined),
        UNAuthorizationStatus::Denied => Ok(NotificationStatus::Denied),
        _ => Ok(NotificationStatus::Enabled),
    }
}

fn error_message(error: *mut NSError) -> Option<String> {
    // The completion block may borrow the optional NSError until it returns.
    unsafe { error.as_ref() }.map(|error| error.localizedDescription().to_string())
}

pub(super) async fn send(
    title: &str, subtitle: &str, description: &str,
) -> Result<(), String> {
    let (tx, mut rx) = channel(1);
    {
        let center = center().ok_or("请使用打包后的 Dockyard.app 发送系统通知")?;
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setSubtitle(&NSString::from_str(subtitle));
        content.setBody(&NSString::from_str(description));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&Uuid::new_v4().to_string()),
            &content,
            None,
        );
        center.addNotificationRequest_withCompletionHandler(
            &request,
            Some(&RcBlock::new(move |error| {
                let _ = tx.try_send(error_message(error).map_or(Ok(()), Err));
            })),
        );
    }
    rx.recv().await.ok_or("macOS 没有返回通知发送结果")?
}
