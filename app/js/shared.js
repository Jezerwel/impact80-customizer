/* Shared by both versions of the app: helpers, default settings, the keyboard's lights and colors. */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clone = v => structuredClone(v);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

const VID = 0x36B0, PID = 0x309F, ROWS = 6, COLS = 16, LAYERS = 4, CELLS = ROWS * COLS * LAYERS;

/* ---------- settings ---------- */
const DEFAULTS = {
  base: null, covering: false, current: null, look: 'forest',
  presets: [
    { id: 'work', name: 'Work', light: { back: { fx: 1, bright: 90, speed: 127, color: [24, 90] }, logo: { fx: 5, bright: 70, speed: 1, color: [24, 90] }, side: { fx: 5, bright: 70, speed: 1, color: [24, 90] } } },
    { id: 'gaming', name: 'Gaming', light: { back: { fx: 32, bright: 160, speed: 160, color: [0, 255] }, logo: { fx: 1, bright: 160, speed: 3, color: [0, 255] }, side: { fx: 1, bright: 160, speed: 3, color: [0, 255] } } },
    { id: 'night', name: 'Night', light: { back: { fx: 1, bright: 30, speed: 127, color: [8, 255] }, logo: { fx: 5, bright: 0, speed: 1, color: [8, 255] }, side: { fx: 5, bright: 20, speed: 1, color: [8, 255] } } }],
  rules: { on: false, list: [] },
  night: { on: false, from: '22:00', to: '07:00', level: 30 },
  away: { lock: false, idle: false, minutes: 10 },
  mic: { on: false, zone: 'logo', color: [0, 255] },
  timer: { minutes: 10, color: [85, 255] },
  live: { mode: 'off', resume: false },
  music: { source: 'pc', style: 'pulse', color: 'keep', gain: 5, floor: 10, zones: ['back', 'logo', 'side'] },
  screen: { bright: 'keep', zones: ['back', 'logo', 'side'] },
  closeToTray: true, toldTray: false,
};
function mergeSettings(s) {
  const out = clone(DEFAULTS);
  for (const [k, d] of Object.entries(out)) if (s?.[k] !== undefined) out[k] = d && typeof d === 'object' && !Array.isArray(d) ? { ...d, ...s[k] } : s[k];
  return out;
}

/* ---------- lights ---------- */
const SMALL = ['Off', 'Wave', 'Fixed wave', 'Spectrum', 'Breathe', 'Solid', 'Shutdown'];
const BIG = 'Off|Solid color|Alphas and mods|Gradient up/down|Gradient left/right|Breathing|Band (saturation)|Band (brightness)|Pinwheel band (saturation)|Pinwheel band (brightness)|Spiral band (saturation)|Spiral band (brightness)|Cycle all|Cycle left/right|Cycle up/down|Cycle out/in|Cycle out/in dual|Rainbow chevron|Cycle pinwheel|Cycle spiral|Dual beacon|Rainbow beacon|Rainbow pinwheels|Flower blooming|Raindrops|Jellybean raindrops|Hue breathing|Hue pendulum|Hue wave|Pixel flow|Digital rain|Reactive|Reactive wide|Reactive multi-wide|Reactive cross|Reactive multi-cross|Reactive nexus|Reactive multi-nexus|Splash|Multi-splash|Solid splash|Solid multi-splash|Starlight|Starlight dual hue|Starlight dual saturation|Riverflow'.split('|');
// The backlight takes brightness as 0-160 but reports it as 0-255. The other zones use 0-160 both ways.
const ZONES = [
  { id: 'back', name: 'Backlight', ch: 3, fx: BIG, solid: 1, speed: 255, noColor: [0, 24, 28, 29, 32], readMax: 255 },
  { id: 'logo', name: 'Logo', ch: 2, fx: SMALL, solid: 5, speed: 4, noColor: [0, 1, 3, 6], readMax: 160 },
  { id: 'side', name: 'Side', ch: 4, fx: SMALL, solid: 5, speed: 4, noColor: [0, 1, 3, 6], readMax: 160 }];
const zone = id => ZONES.find(z => z.id === id);
const FIELD = { color: 4, speed: 3, bright: 1, fx: 2 };
const same = (a, b) => Array.isArray(a) && Array.isArray(b) ? a[0] === b[0] && a[1] === b[1] : a === b;
const sameZone = (a, b) => Object.keys(FIELD).every(f => same(a?.[f], b?.[f]));
const sameLight = (a, b) => ZONES.every(z => sameZone(a?.[z.id], b?.[z.id]));
const goodLight = l => ZONES.every(z => { const v = l?.[z.id]; return v && int(v.bright, 160) && int(v.fx, z.fx.length - 1) && int(v.speed, z.speed) && Array.isArray(v.color) && v.color.length === 2 && v.color.every(c => int(c, 255)); });

/* ---------- colors ---------- */
const css = ([h, s], v = 1) => { const f = n => { const k = (n + h / 255 * 6) % 6; return Math.round(255 * v * (1 - s / 255 * Math.max(0, Math.min(k, 4 - k, 1)))); }; return '#' + [f(5), f(3), f(1)].map(n => n.toString(16).padStart(2, 0)).join(''); };
function fromRgb(r, g, b, oldHue = 0) {
  const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b);
  if (!hi) return null;
  if (!d) return [oldHue, 0];
  const h = hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return [Math.round((h + 6) % 6 / 6 * 255), Math.round(d / hi * 255)];
}
// Brightness has its own slider, so a typed color keeps only its hue and saturation.
function fromHex(s, oldHue) {
  let m = s.trim().replace(/^#/, ''); if (/^[0-9a-f]{3}$/i.test(m)) m = m.replace(/./g, '$&$&');
  return /^[0-9a-f]{6}$/i.test(m) ? fromRgb(...m.match(/../g).map(x => parseInt(x, 16)), oldHue) : null;
}
