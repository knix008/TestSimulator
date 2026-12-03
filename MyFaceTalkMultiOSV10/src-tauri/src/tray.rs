//! The tray icon: the app lives here. Its colour shows the state (green idle, orange ringing, grey
//! do-not-disturb, red dot for missed calls / unread messages); every menu item has a colour icon.

use tauri::image::Image;
use tauri::menu::{IconMenuItem, Menu, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

// Windows draws menu bitmaps at 16 px, so it gets pixel-aligned art; other platforms scale the 32 px art.
macro_rules! menu_icon {
    ($name:literal) => {{
        #[cfg(target_os = "windows")]
        let bytes: &[u8] = include_bytes!(concat!("../icons/tray/", $name, "-16.png"));
        #[cfg(not(target_os = "windows"))]
        let bytes: &[u8] = include_bytes!(concat!("../icons/tray/", $name, "-32.png"));
        bytes
    }};
}

const TRAY_IDLE: &[u8] = include_bytes!("../icons/tray/tray-idle-32.png");
const TRAY_RING: &[u8] = include_bytes!("../icons/tray/tray-ring-32.png");
const TRAY_DND: &[u8] = include_bytes!("../icons/tray/tray-dnd-32.png");
const TRAY_UNREAD: &[u8] = include_bytes!("../icons/tray/tray-unread-32.png");

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Look {
    Idle,
    Ringing,
    Dnd,
    Unread,
}

pub struct Tray {
    pub icon: TrayIcon,
    /// What the icon and tooltip show now (for tests).
    pub shown: std::sync::Mutex<(Look, String)>,
    open: IconMenuItem<tauri::Wry>,
    call: IconMenuItem<tauri::Wry>,
    profile: IconMenuItem<tauri::Wry>,
    settings: IconMenuItem<tauri::Wry>,
    dnd: IconMenuItem<tauri::Wry>,
    about: IconMenuItem<tauri::Wry>,
    quit: IconMenuItem<tauri::Wry>,
}

pub struct Labels {
    pub open: &'static str,
    pub call: &'static str,
    pub profile: &'static str,
    pub settings: &'static str,
    pub dnd_on: &'static str,
    pub dnd_off: &'static str,
    pub about: &'static str,
    pub quit: &'static str,
    pub idle: &'static str,
    pub ringing: &'static str,
    pub busy: &'static str,
    pub dnd_state: &'static str,
    pub unread: &'static str,
}

pub fn labels(language: &str) -> Labels {
    if language == "ko" {
        Labels {
            open: "MyFaceTalk 열기",
            call: "새 통화…",
            profile: "내 정보…",
            settings: "설정…",
            dnd_on: "방해 금지 켜기",
            dnd_off: "방해 금지 끄기 (전화 받기)",
            about: "MyFaceTalk 정보",
            quit: "종료",
            idle: "대기 중",
            ringing: "전화가 왔습니다",
            busy: "통화 중",
            dnd_state: "방해 금지",
            unread: "부재중 전화 / 새 메시지",
        }
    } else if language == "ja" {
        Labels {
            open: "MyFaceTalk を開く",
            call: "新しい通話…",
            profile: "マイ情報…",
            settings: "設定…",
            dnd_on: "おやすみモードをオン",
            dnd_off: "おやすみモードをオフ (着信を受ける)",
            about: "MyFaceTalk について",
            quit: "終了",
            idle: "待機中",
            ringing: "着信があります",
            busy: "通話中",
            dnd_state: "おやすみモード",
            unread: "不在着信 / 新しいメッセージ",
        }
    } else {
        Labels {
            open: "Open MyFaceTalk",
            call: "New call…",
            profile: "My profile…",
            settings: "Settings…",
            dnd_on: "Turn on Do not disturb",
            dnd_off: "Turn off Do not disturb",
            about: "About MyFaceTalk",
            quit: "Quit",
            idle: "Ready",
            ringing: "Incoming call",
            busy: "In a call",
            dnd_state: "Do not disturb",
            unread: "Missed call / new message",
        }
    }
}

fn item(app: &AppHandle, id: &str, label: &str, icon: &[u8]) -> tauri::Result<IconMenuItem<tauri::Wry>> {
    IconMenuItem::with_id(app, id, label, true, Some(Image::from_bytes(icon)?), None::<&str>)
}

pub fn build(app: &AppHandle, language: &str, dnd: bool, on_menu: impl Fn(&AppHandle, &str) + Send + Sync + 'static) -> tauri::Result<Tray> {
    let l = labels(language);
    let open = item(app, "open", l.open, menu_icon!("open"))?;
    let call = item(app, "call", l.call, menu_icon!("call"))?;
    let profile = item(app, "profile", l.profile, menu_icon!("profile"))?;
    let settings = item(app, "settings", l.settings, menu_icon!("settings"))?;
    let dnd_item = if dnd { item(app, "dnd", l.dnd_off, menu_icon!("bell"))? } else { item(app, "dnd", l.dnd_on, menu_icon!("bell-off"))? };
    let about = item(app, "about", l.about, menu_icon!("about"))?;
    let quit = item(app, "quit", l.quit, menu_icon!("quit"))?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &call, &profile, &settings, &sep1, &dnd_item, &about, &sep2, &quit])?;
    let icon = TrayIconBuilder::with_id("main-tray")
        .icon(Image::from_bytes(if dnd { TRAY_DND } else { TRAY_IDLE })?)
        .tooltip(format!("{} — {}", crate::app_title(), if dnd { l.dnd_state } else { l.idle }))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| on_menu(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                crate::show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(Tray { icon, shown: std::sync::Mutex::new((if dnd { Look::Dnd } else { Look::Idle }, String::new())), open, call, profile, settings, dnd: dnd_item, about, quit })
}

impl Tray {
    pub fn set_language(&self, language: &str, dnd: bool) {
        let l = labels(language);
        let _ = self.open.set_text(l.open);
        let _ = self.call.set_text(l.call);
        let _ = self.profile.set_text(l.profile);
        let _ = self.settings.set_text(l.settings);
        let _ = self.about.set_text(l.about);
        let _ = self.quit.set_text(l.quit);
        self.set_dnd(language, dnd);
    }

    pub fn texts(&self) -> Vec<String> {
        [&self.open, &self.call, &self.profile, &self.settings, &self.dnd, &self.about, &self.quit].iter().map(|i| i.text().unwrap_or_default()).collect()
    }

    pub fn set_dnd(&self, language: &str, dnd: bool) {
        let l = labels(language);
        let _ = self.dnd.set_text(if dnd { l.dnd_off } else { l.dnd_on });
        let bytes = if dnd { menu_icon!("bell") } else { menu_icon!("bell-off") };
        if let Ok(image) = Image::from_bytes(bytes) {
            let _ = self.dnd.set_icon(Some(image));
        }
    }

    /// Icon and tooltip for the state; `detail` (caller, address) goes after the state in the tooltip.
    pub fn set_look(&self, look: Look, language: &str, busy: bool, detail: &str) {
        let l = labels(language);
        let (bytes, state) = match look {
            Look::Ringing => (TRAY_RING, l.ringing),
            Look::Dnd => (TRAY_DND, l.dnd_state),
            Look::Unread => (TRAY_UNREAD, l.unread),
            Look::Idle => (TRAY_IDLE, if busy { l.busy } else { l.idle }),
        };
        if let Ok(image) = Image::from_bytes(bytes) {
            let _ = self.icon.set_icon(Some(image));
        }
        let name = crate::app_title();
        let tip = if detail.is_empty() { format!("{name} — {state}") } else { format!("{name} — {state}\n{detail}") };
        let _ = self.icon.set_tooltip(Some(tip.clone()));
        *self.shown.lock().unwrap_or_else(|e| e.into_inner()) = (look, tip);
    }
}

#[cfg(test)]
mod tests {
    use super::labels;

    #[test]
    fn tray_menu_in_every_language() {
        for (lang, quit, open) in [("ko", "종료", "MyFaceTalk 열기"), ("en", "Quit", "Open MyFaceTalk"), ("ja", "終了", "MyFaceTalk を開く")] {
            let l = labels(lang);
            assert_eq!(l.quit, quit);
            assert_eq!(l.open, open);
        }
    }
}

/// The app's tray, once built.
pub fn get(app: &AppHandle) -> Option<tauri::State<'_, Tray>> {
    app.try_state::<Tray>()
}
