/* Connects the shared interface to the Rust program, which owns the keyboard, the lights and the settings. */
const pending = new Map();
let callId = 0;
const call = (cmd, ...args) => new Promise((ok, no) => { pending.set(++callId, { ok, no }); window.ipc.postMessage(JSON.stringify({ id: callId, cmd, args })); });
const post = cmd => window.ipc.postMessage(JSON.stringify({ cmd }));
const listeners = {};
const host = {
  answer(id, good, value) { const p = pending.get(id); pending.delete(id); good ? p?.ok(value) : p?.no(new Error(value)); },
  event(type, value) { listeners[type]?.(value); },
  async live(mode) { await persist(); return call('live', mode); }, login: on => call('login', on), quitReady: () => call('quit'), tray() {},
  // Hiding a page while it draws a frame freezes it in WebView2, so the program hides it once the drawing has stopped.
  resting: 0, rest() { board3d.rest(true); this.resting = setTimeout(() => post('resting'), 150); }, wake() { clearTimeout(this.resting); board3d.rest(false); },
  // Unsaved macros keep a closed window loaded. The program is told early, because a hidden page may not answer.
  kept: false, keep(yes) { if (yes !== this.kept) { this.kept = yes; post(yes ? 'keep' : 'free'); } },
};

/* ---------- keyboard and settings ---------- */
let dev = null, cfg = clone(DEFAULTS), edits = 0, lastCfg = '';
const send = (bytes, match) => call('send', bytes, match);
const readBlock = (command, size) => call('block', command, size);
// The program ignores the parts it owns itself: base, covering and the running effect.
function persist() {
  const now = JSON.stringify(cfg); if (now === lastCfg) return Promise.resolve();
  lastCfg = now; return call('settings', cfg, ++edits);
}
const persistNow = async () => { await persist(); await call('write'); };

const lights = {
  base: null, saved: null, sent: null, layers: {}, holding: false, onchange() {},
  set(id, f, v) { this.base[id][f] = v; cfg.base = clone(this.base); this.onchange(); return call('set', id, f, v, ++edits); },
  setAll(l) { this.base = clone(l); cfg.base = clone(l); persist(); this.onchange(); return call('set-all', l, ++edits); },
  save: () => call('save'), kick: () => call('kick'), release: () => call('release'),
  layer: (name, value) => call('layer', name, value ?? null),
};
const live = {
  mode: 'off', level: 0, color: null, onchange() {},
  async stop(keep) { if (!keep) await call('live', 'off'); },
};
const auto = {
  app: '', seen: new Set(), locked: false, idle: false, off: false, timerEnd: 0, onchange() {},
  tick() { persist(); },
  watch() { call('view', document.hidden ? '' : page); },
  flash: (color, times) => call('flash', color, times ?? 8),
  startTimer: minutes => call('timer', minutes), stopTimer: () => call('timer', null),
  isNight(d = new Date()) {
    if (!cfg.night.on) return false;
    const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; }, now = d.getHours() * 60 + d.getMinutes(), a = mins(cfg.night.from), b = mins(cfg.night.to);
    return a <= b ? now >= a && now < b : now >= a || now < b;
  },
};

/* ---------- what the program reports ---------- */
listeners.say = text => say(text);
listeners.level = ([level, color]) => { live.level = level; live.color = color; };
listeners.state = s => {
  const before = JSON.stringify([lights.base, lights.saved, lights.holding, cfg.current]), wasLive = live.mode;
  // Newer changes made here are still on their way, so keep them.
  if (s.seq >= edits) { if (s.base) { lights.base = s.base; cfg.base = clone(s.base); } if (s.current !== undefined) cfg.current = s.current; }
  if (s.saved) lights.saved = s.saved;
  lights.holding = s.holding; lights.layers = s.layers; cfg.covering = s.covering;
  live.mode = cfg.live.mode = s.live;
  if (s.live === 'off') { live.level = 0; live.color = null; }
  Object.assign(auto, { app: s.app, locked: s.locked, idle: s.idle, off: s.off, timerEnd: s.timerEnd, flashing: s.flashing });
  if (s.app) auto.seen.add(s.app);
  lastCfg = JSON.stringify(cfg);
  link(s);
  if (JSON.stringify([lights.base, lights.saved, lights.holding, cfg.current]) !== before) lights.onchange();
  if (live.mode !== wasLive) live.onchange();
  auto.onchange();
};
