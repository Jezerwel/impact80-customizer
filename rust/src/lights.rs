//! Light values, layers and the arithmetic behind the live effects. No input or output here.
use crate::capture::BINS;
use serde_json::{json, Value};
use std::time::Instant;

pub struct Zone { pub id: &'static str, pub ch: u8, pub effects: u8, pub solid: u8, pub speed: u8, pub read_max: u32 }
/// The backlight takes brightness as 0-160 but reports it as 0-255. The other zones use 0-160 both ways.
pub const ZONES: [Zone; 3] = [
    Zone { id: "back", ch: 3, effects: 46, solid: 1, speed: 255, read_max: 255 },
    Zone { id: "logo", ch: 2, effects: 7, solid: 5, speed: 4, read_max: 160 },
    Zone { id: "side", ch: 4, effects: 7, solid: 5, speed: 4, read_max: 160 },
];
/// Order in which fields are written, as VIA value numbers: color, speed, brightness, effect.
pub const FIELDS: [u8; 4] = [4, 3, 1, 2];

#[derive(Clone, Copy, Default, PartialEq, Debug)]
pub struct Look { pub fx: u8, pub bright: u8, pub speed: u8, pub color: [u8; 2] }
pub type Light = [Look; 3];

/// A look with some values left open.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
pub struct Part { pub fx: Option<u8>, pub bright: Option<u8>, pub speed: Option<u8>, pub color: Option<[u8; 2]> }
pub type Layer = [Part; 3];
impl From<Look> for Part {
    fn from(l: Look) -> Self { Self { fx: Some(l.fx), bright: Some(l.bright), speed: Some(l.speed), color: Some(l.color) } }
}
impl Part {
    pub fn over(&self, l: &mut Look) {
        l.fx = self.fx.unwrap_or(l.fx); l.bright = self.bright.unwrap_or(l.bright); l.speed = self.speed.unwrap_or(l.speed); l.color = self.color.unwrap_or(l.color);
    }
    pub fn holds(&self, field: usize, l: &Look) -> bool {
        match field { 0 => self.color == Some(l.color), 1 => self.speed == Some(l.speed), 2 => self.bright == Some(l.bright), _ => self.fx == Some(l.fx) }
    }
    pub fn remember(&mut self, field: usize, l: &Look) {
        match field { 0 => self.color = Some(l.color), 1 => self.speed = Some(l.speed), 2 => self.bright = Some(l.bright), _ => self.fx = Some(l.fx) }
    }
    pub fn forget(&mut self, field: usize) {
        match field { 0 => self.color = None, 1 => self.speed = None, 2 => self.bright = None, _ => self.fx = None }
    }
}

/// What features put on top of the user's lighting, lowest first.
#[derive(Default)]
pub struct Layers { pub app: Option<Layer>, pub live: Option<Layer>, pub mic: Option<Layer>, pub away: bool, pub alert: Option<Layer> }
impl Layers {
    pub fn any(&self) -> bool { self.app.is_some() || self.live.is_some() || self.mic.is_some() || self.away || self.alert.is_some() }
}

/* ---------- reading and writing settings ---------- */
fn byte(v: &Value, max: u8) -> Option<u8> { v.as_u64().and_then(|n| u8::try_from(n).ok()).filter(|n| *n <= max) }
pub fn parse_color(v: &Value) -> Option<[u8; 2]> {
    let a = v.as_array().filter(|a| a.len() == 2)?;
    Some([byte(&a[0], 255)?, byte(&a[1], 255)?])
}
pub fn parse_light(v: &Value) -> Option<Light> {
    let mut out = Light::default();
    for (l, z) in out.iter_mut().zip(&ZONES) {
        let q = &v[z.id];
        *l = Look { fx: byte(&q["fx"], z.effects - 1)?, bright: byte(&q["bright"], 160)?, speed: byte(&q["speed"], z.speed)?, color: parse_color(&q["color"])? };
    }
    Some(out)
}
pub fn parse_layer(v: &Value) -> Option<Layer> {
    v.as_object()?;
    Some(std::array::from_fn(|i| { let (z, q) = (&ZONES[i], &v[ZONES[i].id]); Part { fx: byte(&q["fx"], z.effects - 1), bright: byte(&q["bright"], 160), speed: byte(&q["speed"], z.speed), color: parse_color(&q["color"]) } }))
}
pub fn light_json(l: &Light) -> Value {
    Value::Object(l.iter().zip(&ZONES).map(|(l, z)| (z.id.into(), json!({ "bright": l.bright, "fx": l.fx, "speed": l.speed, "color": l.color }))).collect())
}

/// Hue and saturation, 0-255. None for black.
fn from_rgb(r: f32, g: f32, b: f32, old_hue: u8) -> Option<[u8; 2]> {
    let hi = r.max(g).max(b);
    let d = hi - r.min(g).min(b);
    if hi <= 0.0 { return None }
    if d <= 0.0 { return Some([old_hue, 0]) }
    let h = if hi == r { (g - b) / d } else if hi == g { 2.0 + (b - r) / d } else { 4.0 + (r - g) / d };
    Some([((h + 6.0) % 6.0 / 6.0 * 255.0).round() as u8, (d / hi * 255.0).round() as u8])
}

/* ---------- music ---------- */
pub struct Style<'a> { pub kind: &'a str, pub color: &'a str, pub gain: f32, pub floor: f32 }
pub struct Music { peak: [f32; 2], pub bass: f32, treble: f32, slow: f32, hue: f32, beat: Option<Instant>, last: Option<Instant> }
impl Default for Music { fn default() -> Self { Self::new(0) } }
impl Music {
    pub fn new(hue: u8) -> Self { Self { peak: [0.12, 0.03], bass: 0.0, treble: 0.0, slow: 0.0, hue: hue as f32, beat: None, last: None } }

    pub fn update(&mut self, bins: &[u8; BINS], m: &Style, base: Option<&Light>) -> Layer {
        // The rates are per 40 ms, scaled to the time that really passed.
        let t = self.last.replace(Instant::now()).map_or(1.0, |l| (l.elapsed().as_secs_f32() / 0.04).min(5.0));
        let avg = |a: usize, b: usize| bins[a..b].iter().map(|v| *v as f32).sum::<f32>() / (b - a) as f32 / 255.0;
        let (raw_bass, raw_treble) = (avg(1, 12), avg(60, 250)); // about 45 to 520 Hz, 2.8 to 11.7 kHz
        // Measured against the loudest recent moment, so quiet and loud music move the lights equally.
        let peak = &mut self.peak;
        let mut hit = |v: f32, i: usize, floor: f32| { peak[i] = v.max(peak[i] * 0.998f32.powf(t)).max(floor); ((v / peak[i]).powi(3) * m.gain / 5.0).min(1.0) };
        self.bass = hit(raw_bass, 0, 0.12).max(self.bass * 0.82f32.powf(t));
        self.treble = hit(raw_treble, 1, 0.03).max(self.treble * 0.75f32.powf(t));
        let beat = raw_bass > self.peak[0] * 0.5 && raw_bass > self.slow * 1.2 && self.beat.is_none_or(|b| b.elapsed().as_millis() > 180);
        self.slow += (raw_bass - self.slow) * (1.0 - 0.92f32.powf(t));
        if beat { self.beat = Some(Instant::now()) }
        if m.kind == "beat" { if beat { self.hue += 58.0 } }
        else if m.kind == "flow" || m.color == "pitch" {
            let (w, total) = (1..180).fold((0.0, 0.0), |(w, s), i| (w + i as f32 * bins[i] as f32, s + bins[i] as f32));
            if total > 0.0 { self.hue += ((w / total * 3.2).min(255.0) - self.hue) * (1.0 - 0.85f32.powf(t)) }
        } else if m.color == "cycle" { self.hue += 0.6 * t }
        self.hue = self.hue.rem_euclid(256.0);

        let own = base.filter(|_| m.color == "keep" && (m.kind == "pulse" || m.kind == "split"));
        std::array::from_fn(|z| {
            let v = match m.kind { "flow" => 0.35 + self.bass * 0.65, "split" if z > 0 => self.treble, _ => self.bass };
            Part {
                fx: Some(ZONES[z].solid), speed: None, bright: Some(((m.floor + (100.0 - m.floor) * v) * 1.6).round() as u8),
                color: Some(own.map_or([self.hue.round() as u32 as u8, 255], |b| b[z].color)),
            }
        })
    }
}

/* ---------- screen ---------- */
#[derive(Default)]
pub struct ScreenColor { now: Option<[f32; 4]>, hue: u8 }
impl ScreenColor {
    /// Moves a quarter of the way to the new color. Returns the color to show and the screen's brightness, 0-1.
    pub fn update(&mut self, goal: [f32; 4]) -> ([u8; 2], f32) {
        let c = self.now.map_or(goal, |n| std::array::from_fn(|i| n[i] + (goal[i] - n[i]) * 0.25));
        self.now = Some(c);
        let [h, s] = if c[0].max(c[1]).max(c[2]) > 6.0 { from_rgb(c[0], c[1], c[2], self.hue).unwrap_or([self.hue, 0]) } else { [self.hue, 0] };
        self.hue = h;
        ([h, (s as f32 * 1.4).round().min(255.0) as u8], c[3])
    }
}
