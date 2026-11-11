use objc2::MainThreadMarker;
use objc2_app_kit::NSWindow;
use objc2_foundation::{NSPoint, NSRect};
use tauri::{AppHandle, Manager};

pub const WIDTH: f64 = 340.0;
pub const HEIGHT: f64 = 540.0;
const GAP: f64 = 4.0;

// AppKit 屏幕坐标以左下角为原点，所有数值均为逻辑点。
// 使用按钮所属屏幕的可见区域，仅在左右边缘限制面板，顶部始终跟随按钮下沿。
fn top_left(icon: NSRect, visible: NSRect, width: f64) -> NSPoint {
    let left = visible.origin.x;
    let right = (left + visible.size.width - width).max(left);
    NSPoint::new(
        (icon.origin.x + icon.size.width / 2.0 - width / 2.0).clamp(left, right),
        icon.origin.y - GAP,
    )
}

pub fn position(app: &AppHandle) -> Result<(), String> {
    let quick = app.get_webview_window("quick").ok_or("快捷面板尚未创建")?;
    let tray = app.tray_by_id("dockyard-tray").ok_or("菜单栏图标尚未创建")?;
    // Tauri 将闭包分发到主线程。按钮和面板都使用 AppKit 坐标，避免跨屏缩放转换。
    tray.with_inner_tray_icon(move |tray| {
        let mtm = MainThreadMarker::new().ok_or("面板定位必须在主线程执行")?;
        let item = tray.ns_status_item().ok_or("菜单栏图标不可用")?;
        let button = item.button(mtm).ok_or("菜单栏按钮不可用")?;
        let status_window = button.window().ok_or("菜单栏窗口不可用")?;
        let screen = status_window.screen().ok_or("菜单栏显示器不可用")?;
        let icon = status_window.convertRectToScreen(button.convertRect_toView(button.bounds(), None));
        if icon.size.width <= 0.0 || icon.size.height <= 0.0 {
            return Err("菜单栏图标尚未完成布局".to_string());
        }
        let pointer = quick.ns_window().map_err(|error| error.to_string())?;
        // ns_window 由 quick 持有，且此处已确认位于 AppKit 主线程。
        let window = unsafe { &*pointer.cast::<NSWindow>() };
        let frame = window.frame();
        let target = top_left(icon, screen.visibleFrame(), frame.size.width);
        if (frame.origin.x - target.x).abs() > 0.5
            || (frame.origin.y + frame.size.height - target.y).abs() > 0.5
        {
            window.setFrameTopLeftPoint(target);
        }
        Ok(())
    })
    .map_err(|error| error.to_string())?
}

pub fn start_following(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(250));
        let handle = app.clone();
        if app.run_on_main_thread(move || {
            if let Some(window) = handle.get_webview_window("quick") {
                if window.is_visible().unwrap_or(false) && position(&handle).is_err() {
                    let _ = window.hide();
                    super::set_tray_state(&handle, false);
                }
            }
        }).is_err() {
            break;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_foundation::NSSize;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> NSRect {
        NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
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
