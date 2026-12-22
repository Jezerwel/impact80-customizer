//! Owns the keyboard, the settings and every light. Runs on one thread; everything else sends it messages.
use crate::capture::{self, Capture, BINS};
use crate::desktop::{self, Desktop};
use crate::hid::Keyboard;
use crate::lights::*;
use crate::Ui;
use serde_json::{json, Map, Value};
use std::io::Write;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tao::event_loop::EventLoopProxy;

pub enum Msg {
    /// A request from the page: id, command, arguments.
    Call(u64, String, Value),
    Sound(u32, Box<[u8; BINS]>),
    Screen(u32, [f32; 4]),
    CaptureFailed(u32, &'static str),
    App(String),
    Mic(Mic),
    Locked(bool),
    Idle(bool),
    Devices,
    Preset(String),
    ToggleLive(&'static str),
    ToggleOff,
    CloseWindow,
    WindowGone,
    /// Puts the user's lighting back, then answers on the channel if there is one.
    Quit(Option<Sender<()>>),
}
#[derive(Clone, Copy, PartialEq)]
pub enum Mic { None, On, Muted }

struct Flash { color: [u8; 2], left: u32, lit: bool, next: Instant }

pub struct Engine {
    tx: Sender<Msg>,
    ui: EventLoopProxy<Ui>,
    desktop: Desktop,
    file: PathBuf,
    trace: Option<(std::fs::File, Instant)>,

    keyboard: Option<Keyboard>,
    problem: String,
    retry_open: u32,
    /// Keymap, macro memory and macro count, read ahead while the window is still opening.
    ahead: Option<(Vec<u8>, Vec<u8>)>,
    macro_count: u8,
    macro_size: usize,

    cfg: Map<String, Value>,
    write_at: Option<Instant>,

    base: Option<Light>,   // what the user chose
    saved: Option<Light>,  // what the keyboard keeps when unplugged, as far as we know
    sent: [Part; 3],       // what we last wrote
    layers: Layers,
    dim: f32,
    covering: bool,
    check: bool,
    hold_until: Option<Instant>,
    retry_at: Option<Instant>,
    waiting: Vec<u64>,

    live: &'static str,
    turn: u32,
    capture: Option<Capture>,
    music: Music,
    screen: ScreenColor,
    meter_at: Instant,

    app: String,
    app_next: Option<(String, Instant)>,
    mic: Mic,
    locked: bool,
    idle: bool,
    off: bool,
    focused: bool,
    page: String,
    /// When it rings, for how many minutes it ran, and the same moment as the page counts time.
    timer: Option<(Instant, f64, u64)>,
    flash: Option<Flash>,
    night_at: Instant,
    seq: u64,
    told: String,
}

const NIGHT_CHECK: Duration = Duration::from_secs(15);

impl Engine {
    pub fn new(tx: Sender<Msg>, ui: EventLoopProxy<Ui>, desktop: Desktop, dir: &std::path::Path, trace: Option<String>) -> Self {
        let file = dir.join("settings.json");
        let cfg = match std::fs::read(&file) {
            Ok(b) => match serde_json::from_slice(&b) {
                Ok(Value::Object(m)) => m,
                _ => { let _ = std::fs::rename(&file, file.with_extension("json.bad")); Map::new() }
            },
            Err(_) => Map::new(),
        };
        let now = Instant::now();
        Self {
            tx, ui, desktop, file, trace: trace.and_then(|t| std::fs::File::create(t).ok()).map(|f| (f, now)),
            keyboard: None, problem: String::new(), retry_open: 0, ahead: None, macro_count: 0, macro_size: 0,
            covering: cfg.get("covering") == Some(&Value::Bool(true)), cfg, write_at: None,
            base: None, saved: None, sent: Default::default(), layers: Default::default(), dim: 1.0, check: false, hold_until: None, retry_at: None, waiting: vec![],
            live: "off", turn: 0, capture: None, music: Default::default(), screen: Default::default(), meter_at: now,
            app: String::new(), app_next: None, mic: Mic::None, locked: false, idle: false, off: false, focused: false, page: String::new(), timer: None, flash: None, night_at: now, seq: 0, told: String::new(),
        }
    }

    pub fn run(mut self, rx: Receiver<Msg>) {
        let resume = match self.at("live", "mode").as_str() { Some("music") => "music", Some("screen") => "screen", _ => "off" };
        let wanted = self.at("live", "resume") == &Value::Bool(true) && resume != "off";
        self.connect();
        if wanted { self.start_live(resume) } else { self.set_live_mode("off") }
        self.tick();
        loop {
            // Messages first, so a write always uses the newest values.
            while let Ok(m) = rx.try_recv() { if self.handle(m) { return } }
            self.timers();
            if self.step() { continue }
            self.tell();
            let got = match self.next_deadline() {
                Some(t) => rx.recv_timeout(t.saturating_duration_since(Instant::now())),
                None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            match got {
                Ok(m) => if self.handle(m) { return },
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    /* ---------- settings ---------- */
    fn at(&self, group: &str, key: &str) -> &Value { self.cfg.get(group).map_or(&Value::Null, |g| &g[key]) }
    fn on(&self, group: &str, key: &str) -> bool { self.at(group, key) == &Value::Bool(true) }
    fn num(&self, group: &str, key: &str, max: f32, default: f32) -> f32 { self.at(group, key).as_f64().map_or(default, |v| (v as f32).clamp(0.0, max)) }
    fn text(&self, group: &str, key: &str) -> &str { self.at(group, key).as_str().unwrap_or("") }
    fn zones(&self, group: &str) -> [bool; 3] {
        let list = self.at(group, "zones").as_array();
        std::array::from_fn(|z| list.is_some_and(|l| l.iter().any(|v| v == ZONES[z].id)))
    }
    fn write_later(&mut self) { self.write_at = Some(Instant::now() + Duration::from_millis(300)); }
    fn write_now(&mut self) {
        self.write_at = None;
        if let Some(b) = &self.base { self.cfg.insert("base".into(), light_json(b)); }
        self.cfg.insert("covering".into(), self.covering.into());
        let tmp = self.file.with_extension("json.tmp");
        let text = serde_json::to_vec_pretty(&self.cfg).unwrap_or_default();
        if let Err(e) = std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &self.file)) { self.say(&format!("Could not save the settings: {e}")); }
    }
    /// Takes the page's settings, except the parts only the engine may change.
    fn take_settings(&mut self, new: &Value) {
        let Value::Object(new) = new else { return };
        let mut cfg = new.clone();
        for k in ["base", "covering", "toldTray"] { cfg.remove(k); if let Some(v) = self.cfg.get(k) { cfg.insert(k.into(), v.clone()); } }
        self.cfg = cfg;
        self.set_live_mode(self.live);
        self.write_later();
        self.tick();
    }

    /* ---------- keyboard ---------- */
    fn send(&mut self, bytes: &[u8], matching: usize) -> Result<crate::hid::Reply, String> {
        let Some(k) = &self.keyboard else { return Err("Keyboard not connected".into()) };
        let r = k.send(bytes, matching);
        if let Some((f, t)) = &mut self.trace { let _ = writeln!(f, "{} {:02x?} {}", t.elapsed().as_millis(), bytes, r.is_ok()); }
        if r.as_ref().is_err_and(|e| e == "Keyboard not connected") { self.lost() }
        r
    }
    fn lost(&mut self) {
        self.keyboard = None; self.base = None; self.ahead = None; self.sent = Default::default(); self.hold_until = None;
        self.answer_waiting(Err("Keyboard not connected"));
    }
    fn connect(&mut self) {
        if self.keyboard.is_some() { return }
        self.keyboard = Keyboard::open();
        if self.keyboard.is_none() { return }
        match self.attach() {
            Ok(()) => { self.problem.clear(); self.retry_open = 0; self.retry_at = None; self.tick() }
            Err(e) => { self.lost(); self.problem = e; if self.retry_open < 5 { self.retry_open += 1; self.retry_at = Some(Instant::now() + Duration::from_secs(1)); } }
        }
    }
    fn attach(&mut self) -> Result<(), String> {
        let v = self.send(&[1], 1)?;
        if u16::from_be_bytes([v[1], v[2]]) != 12 { return Err("This keyboard firmware is not supported".into()) }
        let mut read = Light::default();
        for z in 0..3 { read[z] = self.read_zone(z)? }
        let remembered = self.cfg.get("base").and_then(parse_light);
        match (self.covering, remembered) {
            (true, Some(b)) => { self.base = Some(b); self.sent = Default::default(); }
            (_, b) => {
                // The logo and side report their old effect after "Off", so trust our own note if the rest matches.
                if let Some(b) = b { for z in 1..3 { if b[z].fx == 0 && (Look { fx: 0, ..read[z] }) == b[z] { read[z].fx = 0 } } }
                self.base = Some(read); self.sent = read.map(Part::from); self.covering = false; self.write_later();
            }
        }
        self.saved = self.base;
        self.macro_count = self.send(&[0x0C], 1)?[1];
        let s = self.send(&[0x0D], 1)?;
        self.macro_size = u16::from_be_bytes([s[1], s[2]]) as usize;
        if let Some(k) = &self.keyboard { self.ahead = Some((k.read_block(0x12, 768)?, k.read_block(0x0E, self.macro_size)?)); }
        Ok(())
    }
    fn read_zone(&mut self, z: usize) -> Result<Look, String> {
        let i = &ZONES[z];
        let (b, e, s, c) = (self.send(&[8, i.ch, 1], 3)?, self.send(&[8, i.ch, 2], 3)?, self.send(&[8, i.ch, 3], 3)?, self.send(&[8, i.ch, 4], 3)?);
        Ok(Look { bright: (b[3] as u32 * 160).div_ceil(i.read_max) as u8, fx: e[3].min(i.effects - 1), speed: s[3].min(i.speed), color: [c[3], c[4]] })
    }

    /* ---------- lights ---------- */
    fn want(&self, base: &Light, z: usize) -> Look {
        if self.hold_until.is_some() { return base[z] }
        let l = &self.layers;
        let mut v = base[z];
        for layer in [&l.app, &l.live, &l.mic].into_iter().flatten() { layer[z].over(&mut v) }
        if self.dim < 1.0 { v.bright = (v.bright as f32 * self.dim).round() as u8 }
        if l.away { v.bright = 0 } // brightness, not "Off": the logo and side misreport Off
        if let Some(a) = &l.alert { a[z].over(&mut v) }
        v
    }
    fn settled(&self) -> bool { self.base.is_some_and(|b| b.map(Part::from) == self.sent) }
    fn borrowed(&self) -> bool { self.dim < 1.0 || self.layers.any() }
    fn first_difference(&self, base: &Light) -> Option<(usize, usize, Look)> {
        (0..3).flat_map(|z| (0..4).map(move |f| (z, f))).find_map(|(z, f)| { let w = self.want(base, z); (!self.sent[z].holds(f, &w)).then_some((z, f, w)) })
    }
    /// Does one piece of work. Returns false when the lights are as they should be.
    fn step(&mut self) -> bool {
        if self.retry_at.is_some() { return false }
        match self.try_step() {
            Ok(more) => { if !more { self.answer_waiting(Ok(())) } more }
            Err(e) => {
                if self.keyboard.is_some() { self.retry_at = Some(Instant::now() + Duration::from_secs(1)) }
                self.answer_waiting(Err(&e));
                false
            }
        }
    }
    fn try_step(&mut self) -> Result<bool, String> {
        if self.keyboard.is_none() || self.base.is_none() { return Ok(false) }
        let borrowed = self.borrowed();
        if (if borrowed { !self.covering } else { self.check }) && self.settled() { self.adopt()? }
        self.check = false;
        // Remember that the lights are borrowed, so a crash or unplug cannot turn an effect into "your lighting".
        if borrowed && !self.covering { self.covering = true; self.write_now() }
        let base = self.base.ok_or("Keyboard not connected")?;
        if let Some((z, f, look)) = self.first_difference(&base) {
            self.sent[z].forget(f);
            let mut m = vec![7, ZONES[z].ch, FIELDS[f]];
            match f { 0 => m.extend(look.color), 1 => m.push(look.speed), 2 => m.push(look.bright), _ => m.push(look.fx) }
            self.send(&m, 3)?;
            self.sent[z].remember(f, &look);
            return Ok(true);
        }
        if !borrowed && self.covering { self.covering = false; self.write_now() }
        Ok(false)
    }
    /// Picks up changes made with the keyboard's own Fn keys.
    fn adopt(&mut self) -> Result<(), String> {
        let Some(mut base) = self.base else { return Ok(()) };
        for z in 0..3 {
            let mut r = self.read_zone(z)?;
            if z > 0 && self.sent[z].fx == Some(0) { r.fx = 0 }
            base[z] = r; self.sent[z] = r.into();
        }
        if self.base != Some(base) { self.base = Some(base); self.write_later() }
        Ok(())
    }
    fn save_lighting(&mut self) -> Result<(), String> {
        self.hold_until = Some(Instant::now() + Duration::from_secs(5));
        while self.try_step()? {}
        for z in &ZONES { self.send(&[9, z.ch], 2)?; }
        self.saved = self.base;
        // The keyboard stores the logo and side a moment later, so effects stay away until it has.
        self.hold_until = Some(Instant::now() + Duration::from_secs(5));
        Ok(())
    }
    fn set_base(&mut self, l: Light) { if self.base.is_some() { self.base = Some(l); self.write_later() } }
    fn release(&mut self) {
        self.layers = Default::default(); self.dim = 1.0; self.flash = None;
        while let Ok(true) = self.try_step() {}
        self.write_now();
    }

    /* ---------- live effects ---------- */
    fn set_live_mode(&mut self, mode: &'static str) {
        self.live = mode;
        let live = self.cfg.entry("live").or_insert_with(|| json!({}));
        if live["mode"] != mode { live["mode"] = mode.into(); self.write_later() }
    }
    fn start_live(&mut self, mode: &'static str) {
        self.stop_live();
        self.turn += 1;
        if mode == "music" {
            self.music = Music::new(self.base.map_or(0, |b| b[0].color[0]));
            self.capture = Some(capture::sound(self.turn, self.text("music", "source") == "mic", self.tx.clone()));
        } else {
            self.screen = Default::default();
            self.capture = Some(capture::screen(self.turn, self.tx.clone()));
        }
        self.set_live_mode(mode);
        self.tick();
    }
    fn stop_live(&mut self) {
        self.turn += 1; self.capture = None; self.layers.live = None;
        self.set_live_mode("off");
        self.tick();
    }
    fn on_sound(&mut self, bins: &[u8; BINS]) {
        let mut music = std::mem::take(&mut self.music);
        let style = Style {
            kind: self.text("music", "style"), color: self.text("music", "color"),
            gain: self.num("music", "gain", 10.0, 5.0), floor: self.num("music", "floor", 100.0, 10.0),
        };
        let looks = music.update(bins, &style, self.base.as_ref());
        self.music = music;
        let zones = self.zones("music");
        self.layers.live = Some(std::array::from_fn(|z| if zones[z] { looks[z] } else { Part::default() }));
        self.meter(json!([self.music.bass, null]));
    }
    fn on_screen(&mut self, goal: [f32; 4]) {
        let (color, light) = self.screen.update(goal);
        let bright = (self.text("screen", "bright") == "follow").then_some((8.0 + light * 152.0).round() as u8);
        let zones = self.zones("screen");
        self.layers.live = Some(std::array::from_fn(|z| if zones[z] { Part { fx: Some(ZONES[z].solid), color: Some(color), bright, speed: None } } else { Part::default() }));
        self.meter(json!([light, color]));
    }
    fn meter(&mut self, v: Value) {
        if self.page == "live" && self.meter_at.elapsed() > Duration::from_millis(45) { self.meter_at = Instant::now(); self.event("level", v) }
    }

    /* ---------- automation ---------- */
    fn preset(&self, id: &str) -> Option<Light> { self.cfg.get("presets")?.as_array()?.iter().find(|p| p["id"] == id).and_then(|p| parse_light(&p["light"])) }
    fn is_night(&self) -> bool {
        let mins = |k: &str| { let (h, m) = self.text("night", k).split_once(':')?; Some(h.parse::<u32>().ok()? * 60 + m.parse::<u32>().ok()?) };
        let (true, Some(a), Some(b)) = (self.on("night", "on"), mins("from"), mins("to")) else { return false };
        let now = desktop::minute_of_day();
        if a <= b { now >= a && now < b } else { now >= a || now < b }
    }
    fn tick(&mut self) {
        let rule = self.at("rules", "list").as_array().filter(|_| self.on("rules", "on") && !self.app.is_empty())
            .and_then(|l| l.iter().find(|r| r["app"].as_str().is_some_and(|a| a.to_lowercase() == self.app.to_lowercase()))).and_then(|r| r["preset"].as_str());
        let app = rule.and_then(|id| self.preset(id)).map(|l| l.map(Part::from));
        let mic = (self.on("mic", "on") && self.mic == Mic::Muted).then(|| {
            let z = ZONES.iter().position(|z| z.id == self.text("mic", "zone")).unwrap_or(1);
            let mut l = Layer::default();
            l[z] = Part { fx: Some(ZONES[z].solid), color: Some(parse_color(self.at("mic", "color")).unwrap_or([0, 255])), bright: Some(160), speed: None };
            l
        });
        self.layers.app = app; self.layers.mic = mic;
        self.layers.away = self.off || (self.on("away", "lock") && self.locked) || (self.on("away", "idle") && self.idle && self.live == "off");
        // Full brightness while the window is in front, so edits are visible.
        self.dim = if self.is_night() && !self.focused { self.num("night", "level", 100.0, 30.0) / 100.0 } else { 1.0 };

        let watch = self.on("rules", "on") || self.on("mic", "on") || self.page == "auto";
        if !watch { self.app.clear(); self.app_next = None; self.mic = Mic::None }
        let presets = self.cfg.get("presets").and_then(Value::as_array).map(|l| l.iter().filter_map(|p| Some((p["id"].as_str()?.into(), p["name"].as_str()?.into()))).collect()).unwrap_or_default();
        self.desktop.update(desktop::Menu { presets, live: self.live, off: self.off }, watch, self.num("away", "minutes", 240.0, 10.0) as u32 * 60);
    }
    fn start_flash(&mut self, color: [u8; 2], times: u32) { self.flash = Some(Flash { color, left: times, lit: false, next: Instant::now() }); }

    fn next_deadline(&self) -> Option<Instant> {
        [self.write_at, self.hold_until, self.retry_at, self.app_next.as_ref().map(|a| a.1), self.timer.map(|t| t.0), self.flash.as_ref().map(|f| f.next), self.on("night", "on").then_some(self.night_at)].into_iter().flatten().min()
    }
    fn timers(&mut self) {
        let now = Instant::now();
        if self.write_at.is_some_and(|t| t <= now) { self.write_now() }
        if self.hold_until.is_some_and(|t| t <= now) { self.hold_until = None }
        if self.retry_at.is_some_and(|t| t <= now) { self.retry_at = None; self.connect() }
        if self.app_next.as_ref().is_some_and(|a| a.1 <= now) { self.app = self.app_next.take().unwrap().0; self.tick() }
        if self.on("night", "on") && self.night_at <= now { self.night_at = now + NIGHT_CHECK; self.tick() }
        if let Some((end, minutes, _)) = self.timer {
            if end <= now {
                self.timer = None;
                self.desktop.notify("Timer finished", &format!("{minutes} {} passed.", if minutes == 1.0 { "minute has" } else { "minutes have" }));
                self.start_flash(parse_color(self.at("timer", "color")).unwrap_or([85, 255]), 8);
            }
        }
        if let Some(f) = self.flash.as_mut().filter(|f| f.next <= now) {
            if !f.lit && f.left == 0 { self.flash = None; self.layers.alert = None; return }
            f.lit = !f.lit;
            if f.lit { f.left -= 1 }
            f.next = now + Duration::from_millis(if f.lit { 300 } else { 220 });
            let (color, bright) = (f.color, if f.lit { 160 } else { 0 });
            self.layers.alert = Some(std::array::from_fn(|z| Part { fx: Some(ZONES[z].solid), color: Some(color), bright: Some(bright), speed: None }));
        }
    }

    /* ---------- messages ---------- */
    fn handle(&mut self, m: Msg) -> bool {
        match m {
            Msg::Call(id, cmd, args) => match self.call(id, &cmd, &args) {
                Ok(Some(v)) => self.reply(id, Ok(v)),
                Ok(None) => {}
                Err(e) => self.reply(id, Err(&e)),
            },
            Msg::Sound(turn, bins) => if turn == self.turn { self.on_sound(&bins) },
            Msg::Screen(turn, c) => if turn == self.turn { self.on_screen(c) },
            Msg::CaptureFailed(turn, e) => if turn == self.turn { self.stop_live(); self.say(e) },
            Msg::App(a) => self.app_next = Some((a, Instant::now() + Duration::from_millis(250))),
            Msg::Mic(m) => { self.mic = m; self.tick() }
            Msg::Locked(v) => { self.locked = v; self.tick() }
            Msg::Idle(v) => { self.idle = v; self.tick() }
            Msg::Devices => if self.keyboard.is_some() { let _ = self.send(&[1], 1); } else { self.retry_open = 0; self.connect() },
            Msg::Preset(id) => if let Some(l) = self.preset(&id) { self.set_base(l); self.cfg.insert("current".into(), id.into()); },
            Msg::ToggleLive(m) => if self.live == m { self.stop_live() } else { self.start_live(m) },
            Msg::ToggleOff => { self.off = !self.off; self.tick() }
            Msg::WindowGone => { self.page.clear(); self.focused = false; self.told.clear(); self.tick() }
            Msg::CloseWindow => {
                if self.cfg.get("closeToTray") == Some(&Value::Bool(false)) { return self.quit(None) }
                let _ = self.ui.send_event(Ui::Hide);
                self.focused = false; self.tick();
                if self.cfg.get("toldTray") != Some(&Value::Bool(true)) {
                    self.cfg.insert("toldTray".into(), true.into()); self.write_later();
                    self.desktop.notify("Still running", "Your lighting effects keep working. Use the tray icon to open or quit.");
                }
            }
            Msg::Quit(done) => return self.quit(done),
        }
        false
    }
    fn quit(&mut self, done: Option<Sender<()>>) -> bool {
        // The running effect stays in the settings, so it can start again next time.
        self.capture = None; self.turn += 1;
        // Whatever happens below, the program ends.
        std::thread::spawn(|| { std::thread::sleep(Duration::from_secs(5)); std::process::exit(0) });
        self.release();
        if let Some(d) = done { let _ = d.send(()); }
        self.desktop.close();
        let _ = self.ui.send_event(Ui::Quit);
        true
    }
    /// Answers now with a value, or later when the lights are written (None).
    fn call(&mut self, id: u64, cmd: &str, a: &Value) -> Result<Option<Value>, String> {
        let done = Ok(Some(Value::Null));
        match cmd {
            "load" => { self.told.clear(); return Ok(Some(Value::Object(self.cfg.clone()))) }
            "settings" => { self.seq = a[1].as_u64().unwrap_or(0); self.take_settings(&a[0]); return done }
            "write" => { self.write_now(); return done }
            "send" => {
                let bytes: Vec<u8> = a[0].as_array().ok_or("Bad command")?.iter().map(|b| b.as_u64().and_then(|b| u8::try_from(b).ok())).collect::<Option<_>>().ok_or("Bad command")?;
                if matches!(bytes.first(), Some(5 | 0x0F)) { self.ahead = None }
                return self.send(&bytes, a[1].as_u64().unwrap_or(1) as usize).map(|r| Some(json!(r)));
            }
            "block" => {
                let (c, size) = (a[0].as_u64().unwrap_or(0) as u8, a[1].as_u64().unwrap_or(0).min(4096) as usize);
                let ready = self.ahead.as_ref().map(|(k, m)| if c == 0x12 { k } else { m }).filter(|b| b.len() == size).cloned();
                let bytes = match ready { Some(b) => b, None => self.keyboard.as_ref().ok_or("Keyboard not connected")?.read_block(c, size)? };
                return Ok(Some(json!(bytes)));
            }
            "connect" => { self.retry_open = 0; self.connect(); return done }
            "view" => { self.page = a[0].as_str().unwrap_or("").into(); self.tick(); return done }
            "focus" => { self.focused = a[0] == true; if self.focused { self.check = true } self.tick(); return done }
            "live" => { match a[0].as_str() { Some("music") => self.start_live("music"), Some("screen") => self.start_live("screen"), _ => self.stop_live() } }
            "timer" => {
                self.timer = a[0].as_f64().map(|m| {
                    let wait = Duration::from_secs_f64(m.clamp(0.0, 600.0) * 60.0);
                    (Instant::now() + wait, m, (SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default() + wait).as_millis() as u64)
                });
                return done;
            }
            "flash" => { self.start_flash(parse_color(&a[0]).unwrap_or([0, 255]), a[1].as_u64().unwrap_or(8).min(20) as u32); return done }
            "login" => { if let Some(on) = a[0].as_bool() { desktop::set_login(on)? } return Ok(Some(desktop::login().into())) }
            "save" => { self.save_lighting()?; return done }
            "quit" => { let _ = self.tx.send(Msg::Quit(None)); return done }
            "release" => { self.capture = None; self.turn += 1; self.release(); return done }
            "set" => {
                self.seq = a[3].as_u64().unwrap_or(0);
                let z = ZONES.iter().position(|z| z.id == a[0]).ok_or("Unknown light")?;
                let mut base = self.base.ok_or("Keyboard not connected")?;
                let field = a[1].as_str().unwrap_or("");
                let mut one = light_json(&base); one[ZONES[z].id][field] = a[2].clone();
                base = parse_light(&one).ok_or("Unknown value")?;
                if field == "fx" { self.sent[z].fx = None } // always resend, the keyboard may have been toggled by hand
                self.set_base(base);
            }
            "set-all" => { self.seq = a[1].as_u64().unwrap_or(0); let l = parse_light(&a[0]).ok_or("Unknown lighting")?; self.set_base(l) }
            "kick" => {}
            // Used by the tests to overlap effects in ways that are hard to time by hand.
            "layer" => {
                let part = parse_layer(&a[1]);
                match a[0].as_str() { Some("app") => self.layers.app = part, Some("live") => self.layers.live = part, Some("mic") => self.layers.mic = part, Some("alert") => self.layers.alert = part, Some("away") => self.layers.away = a[1] == true, Some("dim") => self.dim = a[1].as_f64().unwrap_or(1.0) as f32, _ => {} }
            }
            // What Windows would report, for the tests.
            "pretend" => { match a[0].as_str() { Some("mic") => self.mic = if a[1] == "1" { Mic::Muted } else { Mic::On }, Some("locked") => self.locked = a[1] == true, Some("idle") => self.idle = a[1] == true, _ => {} } self.tick() }
            _ => return Err(format!("Unknown request {cmd}")),
        }
        self.waiting.push(id);
        Ok(None)
    }

    /* ---------- answers and events for the page ---------- */
    fn js(&self, code: String) { let _ = self.ui.send_event(Ui::Js(code)); }
    fn event(&self, kind: &str, v: Value) { self.js(format!("host.event({},{v})", json!(kind))) }
    fn say(&self, text: &str) { self.event("say", text.into()) }
    fn reply(&mut self, id: u64, r: Result<Value, &str>) {
        self.tell();
        let (ok, v) = match r { Ok(v) => (true, v), Err(e) => (false, e.into()) };
        self.js(format!("host.answer({id},{ok},{v})"));
    }
    fn answer_waiting(&mut self, r: Result<(), &str>) {
        for id in std::mem::take(&mut self.waiting) { self.reply(id, r.map(|_| Value::Null)) }
    }
    /// Tells the page what changed, if anything did.
    fn tell(&mut self) {
        let l = &self.layers;
        let state = json!({
            "connected": self.base.is_some(), "problem": self.problem, "macros": [self.macro_count, self.macro_size], "seq": self.seq,
            "base": self.base.as_ref().map(light_json), "saved": self.saved.as_ref().map(light_json), "current": self.cfg.get("current"), "covering": self.covering, "holding": self.hold_until.is_some(),
            "layers": { "app": l.app.is_some(), "live": l.live.is_some(), "mic": l.mic.is_some(), "away": l.away }, "live": self.live,
            "app": self.app, "locked": self.locked, "idle": self.idle, "off": self.off, "timerEnd": self.timer.map_or(0, |t| t.2), "flashing": self.flash.is_some(),
        }).to_string();
        if state != self.told { self.js(format!("host.event(\"state\",{state})")); self.told = state }
    }
}
