/* Lighting. Every feature sets a layer here; only this file writes light values to the keyboard. */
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

async function readZone(z) {
  const g = f => send([8, z.ch, f], 3), b = await g(1), e = await g(2), s = await g(3), c = await g(4);
  return { bright: Math.ceil(b[3] * 160 / z.readMax), fx: Math.min(e[3], z.fx.length - 1), speed: Math.min(s[3], z.speed), color: [c[3], c[4]] };
}

const lights = {
  base: null,    // what the user chose
  saved: null,   // what the keyboard keeps when unplugged, as far as we know
  sent: null,    // what we last wrote, per zone and field
  layers: {},    // app, live, mic, away, alert
  dim: 1, holding: false, check: false, busy: null, more: false, onchange() {},

  active() { return this.dim < 1 || Object.values(this.layers).some(Boolean); },
  want(z) {
    const L = this.layers, b = this.base[z.id];
    if (this.holding) return b;
    const v = { ...b, ...L.app?.[z.id], ...L.live?.[z.id], ...L.mic?.[z.id] };
    if (this.dim < 1) v.bright = Math.round(v.bright * this.dim);
    if (L.away) v.bright = 0;                       // brightness, not "Off": the logo and side misreport Off
    return { ...v, ...L.alert?.[z.id] };
  },
  layer(name, value) { this.layers[name] = value; return this.kick(); },
  set(id, f, v) {
    this.base[id][f] = v; cfg.base = clone(this.base); persist();
    if (f === 'fx' && this.sent) this.sent[id].fx = undefined;   // always resend, the keyboard may have been toggled by hand
    this.onchange(); return this.kick();
  },
  setAll(l) { this.base = clone(l); cfg.base = clone(l); persist(); this.onchange(); return this.kick(); },
  settled() { return !!this.sent && ZONES.every(z => sameZone(this.sent[z.id], this.base[z.id])); },

  kick() {
    this.more = true;
    return this.busy ??= (async () => {
      try { while (this.more) { this.more = false; await this.pass(); } }
      catch (e) { if (dev) setTimeout(() => this.kick().catch(() => {}), 1000); throw e; }
      finally { this.busy = null; }
    })();
  },
  async pass() {
    if (!dev || !this.sent) return;
    const over = this.active();
    if ((over ? !cfg.covering : this.check) && this.settled()) await this.adopt();
    this.check = false;
    // Remember that the lights are borrowed, so a crash or unplug cannot turn an effect into "your lighting".
    if (over && !cfg.covering) { cfg.base = clone(this.base); cfg.covering = true; await persistNow(); }
    for (const z of ZONES) for (const f of Object.keys(FIELD)) {
      const v = this.want(z)[f];
      if (same(this.sent[z.id][f], v)) continue;
      this.sent[z.id][f] = undefined;
      await send([7, z.ch, FIELD[f]].concat(v), 3);
      this.sent[z.id][f] = clone(v); this.more = true;
    }
    if (!this.more && !this.active() && cfg.covering) { cfg.covering = false; await persistNow(); }
  },
  // Picks up changes made with the keyboard's own Fn keys.
  async adopt() {
    let changed = false;
    for (const z of ZONES) {
      const before = JSON.stringify(this.base[z.id]), r = await readZone(z), s = this.sent[z.id];
      if (z.id !== 'back' && s.fx === 0) r.fx = 0;
      if (sameZone(r, s) || JSON.stringify(this.base[z.id]) !== before) continue;
      this.base[z.id] = r; this.sent[z.id] = clone(r); changed = true;
    }
    if (changed) { cfg.base = clone(this.base); persist(); this.onchange(); }
  },
  async attach() {
    const read = {};
    for (const z of ZONES) read[z.id] = await readZone(z);
    if (cfg.covering && goodLight(cfg.base)) { this.base = clone(cfg.base); this.sent = { back: {}, logo: {}, side: {} }; }
    else {
      for (const z of ZONES.slice(1)) { const c = cfg.base?.[z.id]; if (c?.fx === 0 && sameZone({ ...read[z.id], fx: 0 }, c)) read[z.id].fx = 0; }
      this.base = read; this.sent = clone(read); cfg.base = clone(read); persist();
    }
    this.saved = clone(this.base); this.onchange();
    await this.kick();
  },
  async save() {
    this.holding = true; clearTimeout(this.hold);
    try { await this.kick(); for (const z of ZONES) await send([9, z.ch], 2); this.saved = clone(this.base); this.onchange(); }
    // The keyboard stores the logo and side a moment later, so effects stay away until it has.
    finally { this.hold = setTimeout(() => { this.holding = false; this.kick().catch(() => {}); }, 5000); }
  },
  // Puts the user's lighting back, for quitting.
  async release() { this.layers = {}; this.dim = 1; if (dev && this.base) await this.kick(); },
};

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
