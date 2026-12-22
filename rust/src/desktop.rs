//! What the app needs from Windows besides its window: tray icon, notifications, active app, microphone mute, lock, idle, plugging in.
use crate::engine::{Mic, Msg};
use crate::Ui;
use std::cell::RefCell;
use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tao::event_loop::EventLoopProxy;
use windows::core::{w, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Devices::HumanInterfaceDevice::GUID_DEVINTERFACE_HID;
use windows::Win32::Foundation::*;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Registry::*;
use windows::Win32::System::RemoteDesktop::*;
use windows::Win32::System::SystemInformation::{GetLocalTime, GetTickCount};
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

pub const NAME: &str = "Impact 80 customizer";
const CLASS: PCWSTR = w!("Impact80Customizer");
const TRAY: u32 = WM_APP + 1;
const SHOW: u32 = WM_APP + 2;
const NOTIFY: u32 = WM_APP + 3;
const WATCH: u32 = WM_APP + 4;
const IDLE_TIMER: usize = 1;
const MIC_TIMER: usize = 2;

#[derive(Default, Clone, PartialEq)]
pub struct Menu { pub presets: Vec<(String, String)>, pub live: &'static str, pub off: bool }

#[derive(Default)]
struct Shared { menu: Mutex<Menu>, idle_seconds: AtomicU32 }
pub struct Desktop { window: isize, shared: Arc<Shared>, watching: bool }

struct State {
    tx: mpsc::Sender<Msg>, ui: EventLoopProxy<Ui>, shared: Arc<Shared>, icon: HICON, taskbar_created: u32,
    hook: Option<HWINEVENTHOOK>, mic: Option<Mic>, app: String, idle: bool,
}
thread_local!(static STATE: RefCell<Option<State>> = const { RefCell::new(None) });

/// Shows the copy of the app that already uses this data folder. Returns false when there is none.
pub fn show_running(data: &str) -> bool {
    unsafe {
        let Ok(other) = FindWindowW(CLASS, &HSTRING::from(data)) else { return false };
        let mut pid = 0;
        GetWindowThreadProcessId(other, Some(&mut pid));
        let _ = AllowSetForegroundWindow(pid);
        PostMessageW(Some(other), SHOW, WPARAM(0), LPARAM(0)).is_ok()
    }
}

/// The app's picture, at the size Windows asks for.
pub fn icon(size: i32) -> HICON {
    static PNG: &[u8] = include_bytes!("../../app/icon.png");
    unsafe { CreateIconFromResourceEx(PNG, true, 0x0003_0000, size, size, LR_DEFAULTCOLOR).unwrap_or_default() }
}

impl Desktop {
    pub fn start(tx: mpsc::Sender<Msg>, ui: EventLoopProxy<Ui>, data: String) -> Self {
        let shared = Arc::new(Shared { idle_seconds: 600.into(), ..Default::default() });
        let (ready, window) = mpsc::channel();
        let s = shared.clone();
        std::thread::spawn(move || unsafe { run(tx, ui, s, &data, ready) });
        Self { window: window.recv().unwrap_or(0), shared, watching: false }
    }
    fn post(&self, m: u32, w: usize, l: isize) { unsafe { let _ = PostMessageW(Some(HWND(self.window as *mut c_void)), m, WPARAM(w), LPARAM(l)); } }
    pub fn update(&mut self, menu: Menu, watch: bool, idle_seconds: u32) {
        *self.shared.menu.lock().unwrap() = menu;
        self.shared.idle_seconds.store(idle_seconds, Relaxed);
        if watch != self.watching { self.watching = watch; self.post(WATCH, watch as usize, 0) }
    }
    pub fn notify(&self, title: &str, text: &str) { self.post(NOTIFY, 0, Box::into_raw(Box::new((title.to_string(), text.to_string()))) as isize) }
    /// Removes the tray icon before the program ends.
    pub fn close(&self) { unsafe { SendMessageW(HWND(self.window as *mut c_void), WM_CLOSE, None, None); } }
}

fn copy(to: &mut [u16], s: &str) { let n = to.len() - 1; for (a, b) in to[..n].iter_mut().zip(s.encode_utf16()) { *a = b } }
fn tray(window: HWND) -> NOTIFYICONDATAW { NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: window, uID: 1, ..Default::default() } }
fn add_tray(window: HWND, icon: HICON) {
    let mut t = tray(window);
    t.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP; t.uCallbackMessage = TRAY; t.hIcon = icon;
    copy(&mut t.szTip, NAME);
    unsafe { let _ = Shell_NotifyIconW(NIM_ADD, &t); }
}

unsafe fn run(tx: mpsc::Sender<Msg>, ui: EventLoopProxy<Ui>, shared: Arc<Shared>, data: &str, ready: mpsc::Sender<isize>) {
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    let module = GetModuleHandleW(None).unwrap_or_default();
    let class = WNDCLASSW { lpfnWndProc: Some(window_proc), hInstance: module.into(), lpszClassName: CLASS, ..Default::default() };
    RegisterClassW(&class);
    let Ok(window) = CreateWindowExW(Default::default(), CLASS, &HSTRING::from(data), WS_OVERLAPPED, 0, 0, 0, 0, None, None, Some(module.into()), None) else { return };
    let icon = icon(GetSystemMetrics(SM_CXSMICON));
    STATE.set(Some(State { tx, ui, shared, icon, taskbar_created: RegisterWindowMessageW(w!("TaskbarCreated")), hook: None, mic: None, app: String::new(), idle: false }));
    add_tray(window, icon);
    let _ = WTSRegisterSessionNotification(window, NOTIFY_FOR_THIS_SESSION);
    let filter = DEV_BROADCAST_DEVICEINTERFACE_W { dbcc_size: size_of::<DEV_BROADCAST_DEVICEINTERFACE_W>() as u32, dbcc_devicetype: DBT_DEVTYP_DEVICEINTERFACE.0, dbcc_classguid: GUID_DEVINTERFACE_HID, ..Default::default() };
    let _ = RegisterDeviceNotificationW(window.into(), &filter as *const _ as *const c_void, DEVICE_NOTIFY_WINDOW_HANDLE);
    SetTimer(Some(window), IDLE_TIMER, 2000, None);
    let _ = ready.send(window.0 as isize);
    let mut m = MSG::default();
    while GetMessageW(&mut m, None, 0, 0).as_bool() { let _ = TranslateMessage(&m); DispatchMessageW(&m); }
}

fn send(m: Msg) { STATE.with_borrow(|s| if let Some(s) = s { let _ = s.tx.send(m); }) }

extern "system" fn window_proc(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        match message {
            TRAY => match l.0 as u32 {
                WM_LBUTTONUP | NIN_BALLOONUSERCLICK => show(),
                WM_RBUTTONUP => open_menu(window),
                _ => {}
            },
            SHOW => show(),
            NOTIFY => {
                let text = Box::from_raw(l.0 as *mut (String, String));
                let mut t = tray(window);
                t.uFlags = NIF_INFO; t.dwInfoFlags = NIIF_USER | NIIF_LARGE_ICON;
                copy(&mut t.szInfoTitle, &text.0); copy(&mut t.szInfo, &text.1);
                let _ = Shell_NotifyIconW(NIM_MODIFY, &t);
            }
            WATCH => watch(window, w.0 != 0),
            WM_TIMER if w.0 == IDLE_TIMER => check_idle(),
            WM_TIMER if w.0 == MIC_TIMER => check_mic(),
            WM_DEVICECHANGE => { if w.0 as u32 == DBT_DEVICEARRIVAL || w.0 as u32 == DBT_DEVICEREMOVECOMPLETE { send(Msg::Devices) } return LRESULT(1) }
            WM_WTSSESSION_CHANGE => match w.0 as u32 { WTS_SESSION_LOCK => send(Msg::Locked(true)), WTS_SESSION_UNLOCK => send(Msg::Locked(false)), _ => {} },
            // Windows is shutting down: give the engine a moment to put the lighting back.
            WM_ENDSESSION if w.0 != 0 => { let (tx, done) = mpsc::channel(); send(Msg::Quit(Some(tx))); let _ = done.recv_timeout(Duration::from_secs(3)); }
            WM_CLOSE => { let _ = Shell_NotifyIconW(NIM_DELETE, &tray(window)); let _ = DestroyWindow(window); }
            WM_DESTROY => PostQuitMessage(0),
            _ => {
                let icon = STATE.with_borrow(|s| s.as_ref().filter(|s| s.taskbar_created == message && message != 0).map(|s| s.icon));
                // Explorer restarted and forgot the icon.
                if let Some(i) = icon { add_tray(window, i) }
                return DefWindowProcW(window, message, w, l);
            }
        }
    }
    LRESULT(0)
}

fn show() { STATE.with_borrow(|s| if let Some(s) = s { let _ = s.ui.send_event(Ui::Show); }) }

unsafe fn open_menu(window: HWND) {
    let Some(menu) = STATE.with_borrow(|s| s.as_ref().map(|s| s.shared.menu.lock().unwrap().clone())) else { return };
    let Ok(m) = CreatePopupMenu() else { return };
    let item = |id: usize, text: &str, on: bool| { let _ = AppendMenuW(m, if on { MF_CHECKED } else { MF_STRING }, id, &HSTRING::from(text.replace('&', "&&"))); };
    let line = || { let _ = AppendMenuW(m, MF_SEPARATOR, 0, None); };
    item(1, "Open", false); line();
    for (i, (_, name)) in menu.presets.iter().enumerate() { item(100 + i, name, false) }
    if !menu.presets.is_empty() { line() }
    item(2, "Music sync", menu.live == "music"); item(3, "Screen match", menu.live == "screen"); item(4, "Lights off", menu.off); line();
    item(5, "Quit", false);
    let mut p = POINT::default();
    let _ = GetCursorPos(&mut p);
    // Without this the menu stays open when the user clicks elsewhere.
    let _ = SetForegroundWindow(window);
    let picked = TrackPopupMenu(m, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY, p.x, p.y, None, window, None).0 as usize;
    let _ = DestroyMenu(m);
    match picked {
        1 => show(),
        2 => send(Msg::ToggleLive("music")),
        3 => send(Msg::ToggleLive("screen")),
        4 => send(Msg::ToggleOff),
        5 => send(Msg::Quit(None)),
        n if n >= 100 => if let Some((id, _)) = menu.presets.get(n - 100) { send(Msg::Preset(id.clone())) },
        _ => {}
    }
}

/* ---------- active app and microphone, only while a feature needs them ---------- */
unsafe fn watch(window: HWND, on: bool) {
    let old = STATE.with_borrow_mut(|s| s.as_mut().and_then(|s| { s.app.clear(); s.mic = None; s.hook.take() }));
    if let Some(h) = old { let _ = UnhookWinEvent(h); }
    if on {
        let hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(foreground_changed), 0, 0, WINEVENT_OUTOFCONTEXT);
        STATE.with_borrow_mut(|s| if let Some(s) = s { s.hook = Some(hook) });
    }
    if on { SetTimer(Some(window), MIC_TIMER, 500, None); check_app(GetForegroundWindow()); check_mic() } else { let _ = KillTimer(Some(window), MIC_TIMER); }
}
extern "system" fn foreground_changed(_: HWINEVENTHOOK, _: u32, window: HWND, _: i32, _: i32, _: u32, _: u32) { check_app(window) }

/// Only the program's name is read, never window titles or contents.
fn check_app(window: HWND) {
    let name = unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(window, Some(&mut pid));
        if pid == 0 { return }
        let Ok(p) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return };
        let (mut path, mut n) = ([0u16; 1024], 1024);
        let r = QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut n);
        let _ = CloseHandle(p);
        if r.is_err() { return }
        String::from_utf16_lossy(&path[..n as usize])
    };
    let Some(name) = std::path::Path::new(&name).file_stem().map(|s| s.to_string_lossy().into_owned()) else { return };
    STATE.with_borrow_mut(|s| if let Some(s) = s { if s.app != name { s.app = name.clone(); let _ = s.tx.send(Msg::App(name)); } });
}
fn check_mic() {
    // The foreground can change without an event, for example while a window is closing.
    check_app(unsafe { GetForegroundWindow() });
    // Asked again every time, because the default microphone can change. Not while STATE is borrowed: these calls can
    // let other window messages in, and those use STATE too.
    let mic = unsafe {
        let volume: windows::core::Result<IAudioEndpointVolume> = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL).and_then(|d| d.GetDefaultAudioEndpoint(eCapture, eCommunications)).and_then(|d| d.Activate(CLSCTX_ALL, None));
        match volume.and_then(|v| v.GetMute()) { Ok(m) if m.as_bool() => Mic::Muted, Ok(_) => Mic::On, Err(_) => Mic::None }
    };
    STATE.with_borrow_mut(|s| if let Some(s) = s { if s.mic != Some(mic) { s.mic = Some(mic); let _ = s.tx.send(Msg::Mic(mic)); } });
}
fn check_idle() {
    let mut i = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    let quiet = unsafe { if !GetLastInputInfo(&mut i).as_bool() { return } GetTickCount().wrapping_sub(i.dwTime) / 1000 };
    STATE.with_borrow_mut(|s| if let Some(s) = s {
        let idle = quiet >= s.shared.idle_seconds.load(Relaxed);
        if idle != s.idle { s.idle = idle; let _ = s.tx.send(Msg::Idle(idle)); }
    });
}

pub fn minute_of_day() -> u32 { let t = unsafe { GetLocalTime() }; t.wHour as u32 * 60 + t.wMinute as u32 }

/* ---------- start with Windows ---------- */
const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
/// Where Task Manager notes that the user switched a start-up program off.
const APPROVED: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run");
const VALUE: PCWSTR = w!("local.impact80.customizer");
fn command() -> String { format!("\"{}\" --hidden", std::env::current_exe().unwrap_or_default().display()) }
pub fn login() -> bool {
    unsafe {
        let (mut b, mut n) = ([0u16; 1024], 2048u32);
        if RegGetValueW(HKEY_CURRENT_USER, RUN, VALUE, RRF_RT_REG_SZ, None, Some(b.as_mut_ptr().cast()), Some(&mut n)).is_err() { return false }
        let set = String::from_utf16_lossy(&b[..n as usize / 2]);
        let (mut a, mut n) = ([0u8; 64], 64u32);
        let off = RegGetValueW(HKEY_CURRENT_USER, APPROVED, VALUE, RRF_RT_REG_BINARY, None, Some(a.as_mut_ptr().cast()), Some(&mut n)).is_ok() && a[0] & 1 == 1;
        set.trim_end_matches('\0').eq_ignore_ascii_case(&command()) && !off
    }
}
pub fn set_login(on: bool) -> Result<(), String> {
    unsafe {
        let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, APPROVED, VALUE);
        let r = if on {
            let c: Vec<u16> = command().encode_utf16().chain([0]).collect();
            RegSetKeyValueW(HKEY_CURRENT_USER, RUN, VALUE, REG_SZ.0, Some(c.as_ptr().cast()), c.len() as u32 * 2)
        } else { RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, VALUE) };
        if r.is_err() && !(r == ERROR_FILE_NOT_FOUND && !on) { return Err("Windows did not accept the change".into()) }
        Ok(())
    }
}
