/* Automation: per-app presets, night dimming, away, microphone and timer alerts. */
const auto = {
  app: '', seen: new Set(), mic: 'none', locked: false, idle: false, off: false, timerEnd: 0, watching: false, onchange() {},

  tick() {
    const rule = cfg.rules.on && cfg.rules.list.find(r => r.app.toLowerCase() === this.app.toLowerCase());
    const L = lights.layers, was = JSON.stringify([L.app, L.mic, L.away, lights.dim]);
    L.app = (rule && cfg.presets.find(p => p.id === rule.preset)?.light) || null;
    L.mic = cfg.mic.on && this.mic === '1' ? { [cfg.mic.zone]: { fx: zone(cfg.mic.zone).solid, color: cfg.mic.color, bright: 160 } } : null;
    L.away = this.off || (cfg.away.lock && this.locked) || (cfg.away.idle && this.idle && live.mode === 'off');
    // Full brightness while this window is in front, so edits are visible.
    lights.dim = this.isNight() && !document.hasFocus() ? cfg.night.level / 100 : 1;
    if (JSON.stringify([L.app, L.mic, L.away, lights.dim]) !== was) lights.kick().catch(() => {});
    this.onchange();
  },
  isNight(d = new Date()) {
    if (!cfg.night.on) return false;
    const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; }, now = d.getHours() * 60 + d.getMinutes(), a = mins(cfg.night.from), b = mins(cfg.night.to);
    return a <= b ? now >= a && now < b : now >= a || now < b;
  },
  // The helper program only runs while something needs it.
  watch(pageOpen) {
    const need = cfg.rules.on || cfg.mic.on || pageOpen;
    if (need !== this.watching) { this.watching = need; host.watch(need); if (!need) { this.app = ''; this.mic = 'none'; } }
  },
  event(type, value) {
    if (type === 'app') { this.seen.add(value); clearTimeout(this.settle); this.settle = setTimeout(() => { this.app = value; this.tick(); }, 250); }
    else if (type === 'mic') { this.mic = value; this.tick(); }
    else if (type === 'locked' || type === 'idle' || type === 'off') { this[type] = value; this.tick(); }
    else if (type === 'watch-failed') { if (this.watching) { this.watching = false; this.app = ''; this.mic = 'none'; this.tick(); say('App and microphone detection stopped'); } }
  },
  async flash(color, times = 8) {
    const turn = this.flashing = {}, on = bright => Object.fromEntries(ZONES.map(z => [z.id, { fx: z.solid, color, bright }]));
    for (let i = 0; i < times && turn === this.flashing; i++) {
      await lights.layer('alert', on(160)).catch(() => {}); await sleep(300);
      if (turn !== this.flashing) return;
      await lights.layer('alert', on(0)).catch(() => {}); await sleep(220);
    }
    if (turn === this.flashing) { this.flashing = null; await lights.layer('alert', null).catch(() => {}); }
  },
  startTimer(minutes) {
    this.stopTimer(); this.timerEnd = Date.now() + minutes * 60000;
    this.timer = setTimeout(() => { this.timerEnd = 0; host.notify('Timer finished', `${minutes} ${minutes === 1 ? 'minute has' : 'minutes have'} passed.`); this.flash(cfg.timer.color); this.onchange(); }, minutes * 60000);
    this.onchange();
  },
  stopTimer() { clearTimeout(this.timer); this.timerEnd = 0; this.onchange(); },
};
