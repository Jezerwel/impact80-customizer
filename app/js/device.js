/* Connection to the keyboard (VIA protocol 12) and small shared helpers. */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clone = v => structuredClone(v);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

const VID = 0x36B0, PID = 0x309F, ROWS = 6, COLS = 16, LAYERS = 4, CELLS = ROWS * COLS * LAYERS;
let dev = null, waiting = null, chain = Promise.resolve();
function onReport(e) {
  if (!waiting) return;
  const r = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
  // Another app (such as a VIA tab) can also trigger replies, so match on the command we sent.
  if (r[0] === 0xFF) waiting.no(new Error('The keyboard rejected the command'));
  else if (waiting.head.every((b, i) => r[i] === b)) waiting.ok(r);
}
// One command at a time; resolves with the reply whose first `match` bytes repeat the command.
function send(bytes, match) {
  const run = () => new Promise((ok, no) => {
    if (!dev) return no(new Error('Keyboard not connected'));
    const t = setTimeout(() => no(new Error('The keyboard did not answer')), 1000);
    waiting = { head: bytes.slice(0, match), ok: r => { clearTimeout(t); ok(r); }, no: e => { clearTimeout(t); no(e); } };
    const buf = new Uint8Array(32); buf.set(bytes);
    dev.sendReport(0, buf).catch(waiting.no);
  }).finally(() => { waiting = null; });
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
const usable = d => d.vendorId === VID && d.productId === PID && d.collections.some(c => c.usagePage === 0xFF60 && c.usage === 0x61);

/* ---------- settings ---------- */
const DEFAULTS = {
  base: null, covering: false, current: null,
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
let cfg = clone(DEFAULTS), saveTimer = 0;
function mergeSettings(s) {
  const out = clone(DEFAULTS);
  for (const [k, d] of Object.entries(out)) if (s?.[k] !== undefined) out[k] = d && typeof d === 'object' && !Array.isArray(d) ? { ...d, ...s[k] } : s[k];
  return out;
}
const persistNow = () => { clearTimeout(saveTimer); return host.save(clone(cfg)); };
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persistNow, 300); };
