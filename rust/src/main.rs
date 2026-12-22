#![windows_subsystem = "windows"]
mod capture;
mod desktop;
mod engine;
mod hid;
mod lights;

use engine::Msg;
use serde_json::Value;
use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};
use tao::dpi::LogicalSize;
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoop, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};
use tao::platform::windows::WindowExtWindows;
use tao::window::{Window, WindowBuilder};
use wry::http::Response;
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

/// Requests to the window thread.
pub enum Ui { Js(String), Show, Reveal, Hide, Resting, Keep(bool), Failed(u32), Quit }

/// The interface is shared with the Electron version; engine.js and boot.js connect it to this program instead.
fn page(path: &str) -> Option<(Cow<'static, [u8]>, &'static str)> {
    let text = |s: &'static str| Cow::Borrowed(s.as_bytes());
    let js = "text/javascript; charset=utf-8";
    Some(match path {
        "/index.html" => {
            let html = include_str!("../../app/index.html");
            let html = ["lights", "live", "auto"].iter().fold(html.to_string(), |h, f| h.replace(&format!("<script src=\"js/{f}.js\"></script>"), ""));
            (html.into_bytes().into(), "text/html; charset=utf-8")
        }
        "/style.css" => (text(include_str!("../../app/style.css")), "text/css; charset=utf-8"),
        "/js/shared.js" => (text(include_str!("../../app/js/shared.js")), js),
        "/js/board3d.js" => (text(include_str!("../../app/js/board3d.js")), js),
        "/js/tables.js" => (text(include_str!("../../app/js/tables.js")), js),
        "/js/macros.js" => (text(include_str!("../../app/js/macros.js")), js),
        "/js/ui.js" => (text(include_str!("../../app/js/ui.js")), js),
        "/js/device.js" => (text(include_str!("../ui/engine.js")), js),
        "/js/boot.js" => (text(include_str!("../ui/boot.js")), js),
        "/favicon.ico" => (Cow::Borrowed(include_bytes!("../../app/icon.png")), "image/png"),
        _ => return None,
    })
}

// The page goes first, then what it stands on.
struct View { web: WebView, _context: WebContext, window: Window, number: u32 }

struct Options { data: PathBuf, web_data: PathBuf, debug_port: Option<String>, unload_after: Duration }

/// How long a closed window stays loaded, so reopening it soon is instant and nothing typed is lost.
const UNLOAD_AFTER: Duration = Duration::from_secs(60);

fn new_window(target: &EventLoopWindowTarget<Ui>) -> Result<Window, Box<dyn std::error::Error>> {
    let window = WindowBuilder::new().with_title(desktop::NAME).with_inner_size(LogicalSize::new(1264, 821)).with_min_inner_size(LogicalSize::new(704, 521)).with_visible(false).build(target)?;
    unsafe {
        use windows::Win32::{Foundation::*, UI::WindowsAndMessaging::*};
        let h = HWND(window.hwnd() as *mut _);
        for (kind, size) in [(ICON_SMALL, SM_CXSMICON), (ICON_BIG, SM_CXICON)] { SendMessageW(h, WM_SETICON, Some(WPARAM(kind as usize)), Some(LPARAM(desktop::icon(GetSystemMetrics(size)).0 as isize))); }
    }
    Ok(window)
}

fn load(window: Window, number: u32, o: &Options, tx: &Sender<Msg>, ui: &EventLoopProxy<Ui>) -> Result<View, Box<dyn std::error::Error>> {
    let mut context = WebContext::new(Some(o.web_data.clone()));
    let mut args = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-networking".to_string();
    if let Some(p) = &o.debug_port { args += &format!(" --remote-debugging-port={p}") }
    let (calls, shell) = (tx.clone(), ui.clone());
    let web = WebViewBuilder::new_with_web_context(&mut context)
        .with_additional_browser_args(args)
        .with_custom_protocol("impact80".into(), |_, request| {
            let r = Response::builder().header("Cache-Control", "no-store");
            match page(request.uri().path()) {
                Some((body, kind)) => r.header("Content-Type", kind).body(body),
                None => r.status(404).body(Cow::Borrowed(&b""[..])),
            }.unwrap()
        })
        .with_ipc_handler(move |request| {
            let Ok(m) = serde_json::from_str::<Value>(request.body()) else { return };
            match m["cmd"].as_str() {
                Some("ready") => { let _ = shell.send_event(Ui::Reveal); }
                Some("resting") => { let _ = shell.send_event(Ui::Resting); }
                Some(c @ ("keep" | "free")) => { let _ = shell.send_event(Ui::Keep(c == "keep")); }
                Some(c) => { let _ = calls.send(Msg::Call(m["id"].as_u64().unwrap_or(0), c.into(), m["args"].clone())); }
                None => {}
            }
        })
        .with_navigation_handler(|url| url.starts_with("http://impact80.localhost/") || url.starts_with("impact80://localhost/") || url.starts_with("blob:"))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_url("impact80://localhost/index.html")
        .build(&window)?;
    // Programs that hook into every window, such as RivaTuner, can crash the browser engine. The keyboard and the lights don't depend on it.
    let failed = ui.clone();
    unsafe {
        use webview2_com::{Microsoft::Web::WebView2::Win32::*, ProcessFailedEventHandler};
        web.webview().add_ProcessFailed(&ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(a) = args { a.ProcessFailedKind(&mut kind)? }
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED { let _ = failed.send_event(Ui::Failed(number)); }
            Ok(())
        })), &mut 0)?;
    }
    Ok(View { web, _context: context, window, number })
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let option = |name: &str| args.iter().find_map(|a| a.strip_prefix(name).map(str::to_string));
    let folder = |variable: &str| PathBuf::from(std::env::var_os(variable).unwrap_or_default()).join(desktop::NAME);
    let test_data = option("--user-data-dir=").map(|d| std::path::absolute(&d).unwrap_or_else(|_| PathBuf::from(d)));
    let data = test_data.clone().unwrap_or_else(|| folder("APPDATA"));
    let o = Options { web_data: test_data.unwrap_or_else(|| folder("LOCALAPPDATA")).join("Window"), debug_port: option("--remote-debugging-port="), unload_after: option("--unload-after=").and_then(|s| s.parse().ok()).map_or(UNLOAD_AFTER, Duration::from_secs), data };
    let id = format!("{} {}", desktop::NAME, o.data.display());
    if desktop::show_running(&id) { return }
    let _ = std::fs::create_dir_all(&o.data);
    run(o, id, args.iter().any(|a| a == "--hidden"), option("--trace="));
}

fn run(o: Options, id: String, hidden: bool, trace: Option<String>) {
    let events: EventLoop<Ui> = EventLoopBuilder::with_user_event().build();
    let ui = events.create_proxy();
    let (tx, rx) = std::sync::mpsc::channel();
    // The keyboard connects while the window is still opening.
    let (engine_tx, engine_ui, dir) = (tx.clone(), ui.clone(), o.data.clone());
    std::thread::spawn(move || {
        let desktop = desktop::Desktop::start(engine_tx.clone(), engine_ui.clone(), id);
        engine::Engine::new(engine_tx, engine_ui, desktop, Path::new(&dir), trace).run(rx)
    });

    let mut view: Option<View> = None;
    let mut unload_at: Option<Instant> = None;
    let mut wanted = !hidden;
    // The page holds macros that are not saved yet.
    let mut keep = false;
    let (mut number, mut failures) = (0, Vec::<Instant>::new());
    events.run(move |event, target, flow| {
        match event {
            Event::NewEvents(StartCause::Init) if !hidden => view = { number += 1; open(target, None, number, &o, &tx, &ui) },
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                unload_at = None;
                if !wanted && !keep && view.take().is_some() { let _ = tx.send(Msg::WindowGone); }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => { let _ = tx.send(Msg::CloseWindow); }
            Event::UserEvent(u) => match u {
                Ui::Js(code) => if let Some(v) = &view { let _ = v.web.evaluate_script(&code); },
                Ui::Show => {
                    wanted = true; unload_at = None;
                    match &view { Some(v) => { let _ = v.web.set_visible(true); let _ = v.web.evaluate_script("host.wake()"); v.window.set_minimized(false); v.window.set_visible(true); v.window.set_focus(); } None => view = { number += 1; open(target, None, number, &o, &tx, &ui) } }
                }
                Ui::Reveal => if let Some(v) = view.as_ref().filter(|v| wanted && !v.window.is_visible()) { v.window.set_visible(true); v.window.set_focus(); let _ = v.web.focus(); },
                Ui::Hide => if let Some(v) = &view { wanted = false; v.window.set_visible(false); let _ = v.web.evaluate_script("host.rest()"); unload_at = Some(Instant::now() + o.unload_after) },
                Ui::Resting => if let Some(v) = view.as_ref().filter(|_| !wanted) { let _ = v.web.set_visible(false); },
                Ui::Keep(yes) => keep = yes,
                Ui::Failed(n) => if view.as_ref().is_some_and(|v| v.number == n) {
                    let View { web, _context, window, .. } = view.take().unwrap();
                    drop(web); keep = false; let _ = tx.send(Msg::WindowGone);
                    failures.retain(|t| t.elapsed() < Duration::from_secs(60)); failures.push(Instant::now());
                    // A closed window comes back when it is opened. One that keeps failing closes, and opening it tries again.
                    if wanted && failures.len() <= 3 { number += 1; view = open(target, Some(window), number, &o, &tx, &ui) } else { wanted = false }
                },
                Ui::Quit => { view = None; *flow = ControlFlow::Exit; return }
            },
            _ => {}
        }
        if *flow != ControlFlow::Exit { *flow = unload_at.map_or(ControlFlow::Wait, ControlFlow::WaitUntil) }
    });
}

fn open(target: &EventLoopWindowTarget<Ui>, window: Option<Window>, number: u32, o: &Options, tx: &Sender<Msg>, ui: &EventLoopProxy<Ui>) -> Option<View> {
    window.map_or_else(|| new_window(target), Ok).and_then(|w| load(w, number, o, tx, ui)).map_err(|e| unsafe {
        use windows::{core::HSTRING, Win32::UI::WindowsAndMessaging::*};
        MessageBoxW(None, &HSTRING::from(format!("The window could not open. Microsoft Edge WebView2 may be missing.\n\n{e}")), &HSTRING::from(desktop::NAME), MB_ICONERROR);
        let _ = tx.send(Msg::Quit(None));
    }).ok()
}
