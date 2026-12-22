/* Live effects: music sync and screen match. */
const live = {
  mode: 'off', level: 0, color: null, onchange() {}, turn: 0,

  // Called through host.live(), because capture has to start from a user action.
  async start(mode) {
    await this.stop();
    const turn = ++this.turn, m = cfg.music, raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    let stream;
    try {
      stream = mode === 'music' && m.source === 'mic' ? await navigator.mediaDevices.getUserMedia({ audio: raw })
        : await navigator.mediaDevices.getDisplayMedia({ video: { width: { max: 192 }, height: { max: 108 }, frameRate: { max: mode === 'screen' ? 12 : 1 } }, audio: mode === 'music' && raw });
    } catch (e) { say(mode === 'music' ? 'Could not get the sound' : 'Could not read the screen'); return false; }
    if (turn !== this.turn) { stream.getTracks().forEach(t => t.stop()); return false; }
    if (mode === 'music' && !stream.getAudioTracks().length) { stream.getTracks().forEach(t => t.stop()); say('No sound device was found'); return false; }
    this.stream = stream; this.mode = cfg.live.mode = mode; persist();
    (mode === 'music' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0]).onended = () => { if (turn === this.turn) this.stop(); };
    this.loop = (mode === 'music' ? this.music(turn, stream) : this.screen(turn, stream)).catch(e => { if (turn === this.turn) { say(e.message); this.stop(); } });
    this.onchange(); return true;
  },
  async stop(keep) {
    this.turn++;
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    this.ctx?.close(); this.ctx = null; this.level = 0; this.color = null;
    if (this.mode === 'off') return;
    this.mode = 'off'; if (!keep) { cfg.live.mode = 'off'; persist(); }
    this.onchange(); await lights.layer('live', null).catch(() => {});
  },
  show(zones, value) {
    const l = {};
    for (const id of zones) { const v = value(id); l[id] = { ...v, fx: zone(id).solid }; }
    lights.layer('live', l).catch(() => {});
  },

  async music(turn, stream) {
    const ctx = this.ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = .5;
    ctx.createMediaStreamSource(stream).connect(an);
    const bins = new Uint8Array(an.frequencyBinCount), avg = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += bins[i]; return s / (b - a) / 255; };
    const peak = [.12, .03]; let bass = 0, treble = 0, slow = 0, lastBeat = 0, hue = lights.base?.back.color[0] ?? 0;
    while (turn === this.turn) {
      const m = cfg.music, now = performance.now();
      an.getByteFrequencyData(bins);
      // Measured against the loudest recent moment, so quiet and loud music move the lights equally.
      const hit = (v, i) => { peak[i] = Math.max(v, peak[i] * .998, i ? .03 : .12); return Math.min(1, (v / peak[i]) ** 3 * m.gain / 5); }, rawBass = avg(1, 12);   // about 45 to 520 Hz
      bass = Math.max(hit(rawBass, 0), bass * .82);
      treble = Math.max(hit(avg(60, 250), 1), treble * .75);                       // about 2.8 to 11.7 kHz
      const beat = rawBass > peak[0] * .5 && rawBass > slow * 1.2 && now - lastBeat > 180; slow += (rawBass - slow) * .08;
      let w = 0, tot = 0; for (let i = 1; i < 180; i++) { w += i * bins[i]; tot += bins[i]; }
      if (beat) lastBeat = now;
      if (m.style === 'beat') { if (beat) hue += 58; }
      else if (m.style === 'flow' || m.color === 'pitch') { if (tot) hue += (Math.min(255, w / tot * 3.2) - hue) * .15; }
      else if (m.color === 'cycle') hue += .6;
      hue = (hue + 256) % 256;
      const own = m.color === 'keep' && (m.style === 'pulse' || m.style === 'split'), h = Math.round(hue) & 255;
      const bright = v => Math.round((m.floor + (100 - m.floor) * v) * 1.6);
      this.level = bass;
      this.show(m.zones, id => ({
        bright: bright(m.style === 'flow' ? .35 + bass * .65 : m.style === 'split' && id !== 'back' ? treble : bass),
        color: own && lights.base ? lights.base[id].color : [h, 255] }));
      await sleep(40);                                                                // at most 25 updates a second
    }
  },

  async screen(turn, stream) {
    const reader = new MediaStreamTrackProcessor({ track: stream.getVideoTracks()[0], maxBufferSize: 1 }).readable.getReader();
    const cv = new OffscreenCanvas(32, 18), g = cv.getContext('2d', { willReadFrequently: true });
    let goal = null, cur = null, hue = 0;
    (async () => {
      for (;;) {
        const { value, done } = await reader.read(); if (done) return;
        g.drawImage(value, 0, 0, 32, 18); value.close();
        const p = g.getImageData(0, 0, 32, 18).data; let r = 0, gr = 0, b = 0, t = 0, lum = 0;
        for (let i = 0; i < p.length; i += 4) {
          // Colorful pixels count more, otherwise most screens average out to gray.
          const w = 8 + Math.max(p[i], p[i + 1], p[i + 2]) - Math.min(p[i], p[i + 1], p[i + 2]);
          r += p[i] * w; gr += p[i + 1] * w; b += p[i + 2] * w; t += w; lum += Math.max(p[i], p[i + 1], p[i + 2]);
        }
        goal = [r / t, gr / t, b / t, lum / (p.length / 4) / 255];
      }
    })().catch(() => {});
    while (turn === this.turn) {
      if (goal) {
        cur = cur ? cur.map((v, i) => v + (goal[i] - v) * .25) : goal;
        const c = Math.max(cur[0], cur[1], cur[2]) > 6 ? fromRgb(cur[0], cur[1], cur[2], hue) : [hue, 0]; hue = c[0];
        const color = [c[0], Math.min(255, Math.round(c[1] * 1.4))]; this.color = color; this.level = cur[3];
        this.show(cfg.screen.zones, () => ({ color, ...(cfg.screen.bright === 'follow' && { bright: Math.round(8 + cur[3] * 152) }) }));
      }
      await sleep(60);
    }
  },
};
