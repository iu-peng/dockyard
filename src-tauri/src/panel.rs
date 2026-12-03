use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyObject, MainThreadMarker};
use objc2_app_kit::{NSEvent, NSEventMask, NSScreen, NSWindow};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use std::{cell::RefCell, ptr::NonNull};
use tauri::{AppHandle, Manager};

pub const WIDTH: f64 = 340.0;
pub const HEIGHT: f64 = 540.0;
const GAP: f64 = 4.0;

#[derive(Clone, Copy)]
struct Anchor {
    icon: NSRect,
    visible: NSRect,
}

thread_local! {
    // AppKit 状态仅在主线程访问。一次展开使用同一份点击锚点。
    static CLICK_ANCHOR: RefCell<Option<Anchor>> = const { RefCell::new(None) };
    static OPEN_ICON: RefCell<Option<NSRect>> = const { RefCell::new(None) };
    static CLICK_MONITORS: RefCell<Vec<Retained<AnyObject>>> = const { RefCell::new(Vec::new()) };
}

fn contains(rect: NSRect, point: NSPoint) -> bool {
    point.x >= rect.origin.x && point.x < rect.origin.x + rect.size.width
        && point.y >= rect.origin.y && point.y < rect.origin.y + rect.size.height
}

// macOS 镜像菜单栏会沿用主屏 NSStatusBarWindow 的 frame，事件局部坐标仍对应真实点击。
// 用全局鼠标位置减去事件在状态栏窗口中的局部位置，得到被点击副本的原生坐标。
fn clicked_icon(mouse: NSPoint, local: NSPoint, size: NSSize) -> NSRect {
    NSRect::new(NSPoint::new(mouse.x - local.x, mouse.y - local.y), size)
}

fn remember_status_click(app: &AppHandle, event: &NSEvent) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some(event_window) = event.window(mtm) else { return };
    let Some(tray) = app.tray_by_id("dockyard-tray") else { return };
    let event_number = event_window.windowNumber();
    let local = event.locationInWindow();
    let mouse = NSEvent::mouseLocation();
    let _ = tray.with_inner_tray_icon(move |tray| {
        let Some(mtm) = MainThreadMarker::new() else { return };
        let Some(item) = tray.ns_status_item() else { return };
        let Some(button) = item.button(mtm) else { return };
        let Some(window) = button.window() else { return };
        if window.windowNumber() != event_number { return; }
        let icon = clicked_icon(mouse, local, window.frame().size);
        if let Some(screen) = NSScreen::screens(mtm).iter().find(|screen| contains(screen.frame(), mouse)) {
            CLICK_ANCHOR.with(|anchor| *anchor.borrow_mut() = Some(Anchor { icon, visible: screen.visibleFrame() }));
        }
    });
}

// AppKit 屏幕坐标以左下角为原点，所有数值均为逻辑点。
fn top_left(icon: NSRect, visible: NSRect, width: f64) -> NSPoint {
    let left = visible.origin.x;
    let right = (left + visible.size.width - width).max(left);
    NSPoint::new(
        (icon.origin.x + icon.size.width / 2.0 - width / 2.0).clamp(left, right),
        icon.origin.y - GAP,
    )
}

pub fn position(app: &AppHandle) -> Result<(), String> {
    MainThreadMarker::new().ok_or("面板定位必须在主线程执行")?;
    let anchor = CLICK_ANCHOR.with(|anchor| anchor.borrow_mut().take())
        .ok_or("尚未取得状态栏点击位置，请重新点击图标")?;
    let quick = app.get_webview_window("quick").ok_or("快捷面板尚未创建")?;
    let pointer = quick.ns_window().map_err(|error| error.to_string())?;
    // ns_window 由 quick 持有，且此处已确认位于 AppKit 主线程。
    let window = unsafe { &*pointer.cast::<NSWindow>() };
    let target = top_left(anchor.icon, anchor.visible, window.frame().size.width);
    window.setFrameTopLeftPoint(target);
    OPEN_ICON.with(|icon| *icon.borrow_mut() = Some(anchor.icon));
    Ok(())
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("quick") {
        let _ = window.hide();
    }
    OPEN_ICON.with(|anchor| *anchor.borrow_mut() = None);
    super::set_tray_state(app, false);
}

pub fn resize(quick: &tauri::WebviewWindow, height: u32) -> Result<(), String> {
    if quick.label() != "quick" {
        return Err("只能调整快捷面板大小".into());
    }
    MainThreadMarker::new().ok_or("快捷面板必须在主线程调整大小")?;
    let pointer = quick.ns_window().map_err(|error| error.to_string())?;
    // quick 持有原生窗口。调整底边的位置可固定菜单栏下方的顶部锚点。
    let window = unsafe { &*pointer.cast::<NSWindow>() };
    let mut frame = window.frame();
    let height = f64::from(height).clamp(1.0, HEIGHT);
    if frame.size.height != height {
        frame.origin.y += frame.size.height - height;
        frame.size.height = height;
        window.setFrame_display(frame, true);
    }
    Ok(())
}

fn dismiss_on_outside_click(app: &AppHandle) {
    let Some(quick) = app.get_webview_window("quick") else { return };
    if !quick.is_visible().unwrap_or(false) { return; }
    let Ok(pointer) = quick.ns_window() else { return };
    // NSEvent 的鼠标监视回调均由 AppKit 在主线程执行。
    let window = unsafe { &*pointer.cast::<NSWindow>() };
    let point = NSEvent::mouseLocation();
    let on_icon = OPEN_ICON.with(|anchor| anchor.borrow().is_some_and(|icon| contains(icon, point)));
    if !contains(window.frame(), point) && !on_icon {
        hide(app);
    }
}

pub fn start_monitoring(app: AppHandle) -> Result<(), String> {
    MainThreadMarker::new().ok_or("鼠标监听必须在主线程安装")?;
    let mask = NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown | NSEventMask::OtherMouseDown;
    let local_app = app.clone();
    let local_handler = RcBlock::new(move |event: NonNull<NSEvent>| {
        // 本地监听先于状态栏 action 执行，此时点击位置和局部坐标属于同一个事件。
        remember_status_click(&local_app, unsafe { event.as_ref() });
        dismiss_on_outside_click(&local_app);
        event.as_ptr()
    });
    // 原样返回输入事件，保留按钮、文本选择和其他窗口的正常交互。
    let local = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &local_handler) }
        .ok_or("无法安装应用内点击监听")?;
    let global_handler = RcBlock::new(move |_event: NonNull<NSEvent>| {
        dismiss_on_outside_click(&app);
    });
    let Some(global) = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &global_handler) else {
        unsafe { NSEvent::removeMonitor(&local) };
        return Err("无法安装应用外点击监听".to_string());
    };
    CLICK_MONITORS.with(|monitors| monitors.borrow_mut().extend([local, global]));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> NSRect {
        NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
    }

    #[test]
    fn mirrored_status_click_uses_event_local_offset() {
        let size = NSSize::new(34.0, 24.0);
        assert_eq!(clicked_icon(NSPoint::new(-873.0, 1614.0), NSPoint::new(17.0, 12.0), size), rect(-890.0, 1602.0, 34.0, 24.0));
        assert_eq!(clicked_icon(NSPoint::new(560.0, 885.0), NSPoint::new(10.0, 9.0), size), rect(550.0, 876.0, 34.0, 24.0));
    }

    #[test]
    fn click_hit_testing_uses_native_coordinates_on_each_display() {
        let panel = rect(-1043.0, 867.0, WIDTH, HEIGHT);
        assert!(contains(panel, NSPoint::new(-1000.0, 1000.0)));
        assert!(!contains(panel, NSPoint::new(397.0, 1000.0)));
        assert!(!contains(panel, NSPoint::new(-1043.0, 1407.0)));
        assert!(contains(rect(-891.0, 1407.0, 36.0, 24.0), NSPoint::new(-873.0, 1419.0)));
    }

    #[test]
    fn anchors_below_button_in_native_points() {
        let visible = rect(0.0, 25.0, 1440.0, 851.0);
        assert_eq!(top_left(rect(1160.0, 876.0, 24.0, 24.0), visible, WIDTH), NSPoint::new(1002.0, 872.0));
        assert_eq!(top_left(rect(300.0, 876.0, 17.0, 24.0), visible, WIDTH), NSPoint::new(138.5, 872.0));
    }

    #[test]
    fn uses_button_screen_for_horizontal_edges() {
        let visible = rect(-1920.0, 0.0, 1920.0, 1056.0);
        assert_eq!(top_left(rect(-100.0, 1056.0, 24.0, 24.0), visible, WIDTH), NSPoint::new(-340.0, 1052.0));
        assert_eq!(top_left(rect(-1910.0, 1056.0, 24.0, 24.0), visible, WIDTH), NSPoint::new(-1920.0, 1052.0));
    }

    #[test]
    fn follows_vertically_stacked_and_offset_screens() {
        let above = rect(0.0, 900.0, 1920.0, 1056.0);
        assert_eq!(top_left(rect(1000.0, 1956.0, 24.0, 24.0), above, WIDTH), NSPoint::new(842.0, 1952.0));
        let below = rect(200.0, -1080.0, 1920.0, 1056.0);
        assert_eq!(top_left(rect(1000.0, -24.0, 24.0, 24.0), below, WIDTH), NSPoint::new(842.0, -28.0));
    }

    #[test]
    fn preserves_anchor_when_screen_is_short_or_narrow() {
        assert_eq!(top_left(rect(100.0, 276.0, 24.0, 24.0), rect(0.0, 0.0, 300.0, 276.0), WIDTH), NSPoint::new(0.0, 272.0));
    }
}
