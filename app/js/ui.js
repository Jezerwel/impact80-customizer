/* Pages and wiring. */
let toastTimer = 0, page = 'light';
function say(text, undoFn) {
  const t = $('toast'), b = t.lastElementChild;
  t.firstElementChild.textContent = text; b.hidden = !undoFn; b.onclick = () => { t.classList.remove('on'); undoFn(); };
  t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), undoFn ? 7000 : 4000);
}
const fail = e => say(e.message);
let acting = false;
async function act(fn) { if (acting) return; acting = true; try { await fn(); } catch (e) { fail(e); } finally { acting = false; } }
const pressed = (list, on, attr = 'aria-pressed') => { for (const b of list) on(b) ? b.setAttribute(attr, true) : attr === 'aria-pressed' ? b.setAttribute(attr, false) : b.removeAttribute(attr); };
const zoneList = ids => new Intl.ListFormat('en').format(ZONES.filter(z => ids.includes(z.id)).map(z => z.name));

// A keyboard picture. The keys are made once and then updated, so a cap can move when its state changes.
function paintBoard(el, tag, cell) {
  if (!el.querySelector('.k')) {
    const u = 100 / CASE.w, v = 100 / CASE.h;
    el.insertAdjacentHTML('beforeend', BOARD.map(([y, x, w]) => `<${tag} class="k" style="left:${(x + CASE.x + .035) * u}%;top:${(y + CASE.y + .035) * v}%;width:${(w - .07) * u}%;height:${.93 * v}%;--x:${x}"><span></span></${tag}>`).join(''));
  }
  el.querySelectorAll('.k').forEach((k, i) => {
    const [, , , r, c] = BOARD[i], { text = '', attr = {}, cls = {} } = cell(r, c), cap = k.firstElementChild;
    if (cap.textContent !== text) cap.textContent = text;
    for (const n in attr) if (k.getAttribute(n) !== String(attr[n])) k.setAttribute(n, attr[n]);
    for (const n in cls) k.classList.toggle(n, cls[n]);
  });
}
const legend = (l, r, c) => { const n = map.length ? label(map[at(l, r, c)]) : ''; return SHORT[n] ?? n; };
// The filled part of a slider cannot be styled from its value alone.
const fillSliders = () => { for (const s of document.querySelectorAll('input[type=range]')) s.style.setProperty('--f', (s.value - s.min) / (s.max - s.min) * 100 + '%'); };
addEventListener('input', fillSliders);

/* ---------- lighting ---------- */
const glow = id => { const q = lights.base[id], rainbow = !!q.fx && zone(id).noColor.includes(q.fx); return { rainbow, p: q.fx ? (q.bright / 160) ** .7 : 0, color: rainbow ? '#c86bff' : css(q.color) }; };
// Each page shows the same 3D keyboard: with your lights, with the selected key, or with the tested keys lit.
const POSES = { light: ['stage', { yaw: -.23, pitch: .84, fill: .9, free: true, front: true }], map: ['map-stage', { yaw: 0, pitch: 1.08, fill: .94 }], test: ['test-stage', { yaw: 0, pitch: 1.0, fill: .94 }] };
const ARROWS = { Up: '↑', Down: '↓', Left: '←', Right: '→' };
let sweep = 0;
function draw3d() {
  if (!POSES[page] || !lights.base) return;
  const [el, pose] = POSES[page], b = glow('back'), l = glow('logo'), s = glow('side'), off = { color: '#000000', p: 0 }, testing = page === 'test', plain = page !== 'light', L = page === 'map' ? layer : 0;
  board3d.mount($(el), pose);
  board3d.set({
    id: cfg.look, texts: BOARD.map(([, , , r, c]) => { const t = legend(L, r, c); return ARROWS[t] ?? t; }), sweep: performance.now() < sweep, logo: testing ? off : l, side: plain ? off : s, mean: testing ? off : b,
    back: BOARD.map(([, x, , r, c]) => {
      if (testing) { const i = r * COLS + c; return { color: test.twice[map[at(0, r, c)]] ? '#ff2a1f' : '#35e07a', p: test.seen.has(i) ? 1 : 0, down: test.down.has(i) }; }
      return { color: b.rainbow ? css([Math.round(x / 19 * 217), 255]) : b.color, p: b.p, selected: page === 'map' && at(L, r, c) === sel };
    }),
  });
}
$('looks').onclick = e => { const b = e.target.closest('[data-look]'); if (b) { cfg.look = b.dataset.look; persist(); drawLight(); } };
const DOTS = [['Red', 0, 255], ['Orange', 18, 255], ['Yellow', 42, 255], ['Green', 85, 255], ['Cyan', 128, 255], ['Blue', 170, 255], ['Purple', 190, 255], ['Pink', 220, 255], ['Warm white', 24, 90], ['White', 0, 0]];
let zid = 'back';
$('preview').innerHTML = `<div class="glow"></div><div class="case"></div><div class="strip"></div><button class="logo" aria-label="Logo light" style="left:${(CASE.bar[0] + CASE.x - .1) / CASE.w * 100}%;top:${(CASE.y + CASE.bar[1] - .35) / CASE.h * 100}%;width:${1.2 / CASE.w * 100}%;height:${.7 / CASE.h * 100}%"></button>`;
$('looks').innerHTML = Object.entries(LOOKS).map(([id, l]) => `<button data-look="${id}" title="${l.name}" aria-label="${l.name}" style="--a:${l.case};--b:${l.accent ?? l.rows[2]}"></button>`).join('');
paintBoard($('preview'), 'div', () => ({}));
$('zone').innerHTML = ZONES.map(z => `<button data-z="${z.id}">${z.name}</button>`).join('');
$('color').innerHTML = `<div class="pad" id="pad" tabindex="0" role="slider" aria-label="Color. Left and right change the hue, up and down change the strength." aria-valuemin="0" aria-valuemax="255"><i></i></div>
  <div class="dots" id="dots">${DOTS.map(([n, h, s]) => `<button title="${n}" aria-label="${n}" data-h="${h}" data-s="${s}" style="background:${css([h, s])}"></button>`).join('')}<input type="text" id="hex" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Hex color"></div>`;

function drawLight() {
  if (!lights.base) return;
  const z = zone(zid), v = lights.base[zid], name = css(v.color).toUpperCase();
  pressed($('zone').children, b => b.dataset.z === zid);
  if ($('fx').dataset.z !== zid) { $('fx').innerHTML = z.fx.map((n, i) => `<option value="${i}">${n}</option>`).join(''); $('fx').dataset.z = zid; $('speed').max = z.speed; }
  $('fx').value = v.fx; $('bright').value = v.bright; $('speed').value = v.speed;
  $('brightv').textContent = Math.round(v.bright / 1.6) + '%'; $('speedv').textContent = Math.round(v.speed / z.speed * 100) + '%';
  $('motion').hidden = !v.fx; $('color').hidden = z.noColor.includes(v.fx);
  const dot = $('pad').firstElementChild;
  dot.style.left = v.color[0] / 2.55 + '%'; dot.style.top = 100 - v.color[1] / 2.55 + '%'; dot.style.background = name;
  $('pad').setAttribute('aria-valuenow', v.color[0]); $('pad').setAttribute('aria-valuetext', name);
  if (document.activeElement !== $('hex')) $('hex').value = name;
  pressed($('dots').querySelectorAll('button'), b => +b.dataset.s === v.color[1] && (!v.color[1] || +b.dataset.h === v.color[0]));

  // The picture shows color and brightness, not the movement of an effect.
  const put = (el, o) => { for (const k in o) el.style.setProperty(k, o[k]); }, b = glow('back'), l = glow('logo'), s = glow('side'), pc = q => (q.p ? 25 + q.p * 75 : 0) + '%';
  put($('preview'), { '--p': pc(b) });
  for (const k of $('preview').querySelectorAll('.k')) k.style.setProperty('--lit', b.rainbow ? `hsl(${k.style.getPropertyValue('--x') * 19} 90% 58%)` : b.color);
  put($('preview').querySelector('.logo'), { '--p': pc(l), '--lit': l.color });
  for (const n of ['.strip', '.glow']) put($('preview').querySelector(n), { '--p': pc(s), '--fill': s.rainbow ? 'linear-gradient(90deg,#f44,#fc3,#4d6,#3cf,#66f,#f4c)' : s.color });
  pressed($('looks').children, b => b.dataset.look === cfg.look);
  if (page === 'light') draw3d();
  fillSliders();
  $('revert').disabled = sameLight(lights.base, lights.saved);
  const cur = cfg.presets.find(p => p.id === cfg.current), exact = cur && sameLight(cur.light, lights.base);
  $('presets').innerHTML = cfg.presets.map(p => `<button class="preset" data-p="${p.id}" aria-pressed="${p === cur && exact}"><span>${ZONES.map(({ id, noColor }) => { const q = p.light[id]; return `<i style="display:inline-block;background:${!q.fx || !q.bright ? '#333' : noColor.includes(q.fx) ? 'linear-gradient(90deg,#f44,#fc3,#3cf,#f4c)' : css(q.color)}"></i>`; }).join('')}</span>${esc(p.name)}</button>`).join('')
    + `<button data-do="new">Save as preset</button>` + (cur ? (exact ? '' : `<button data-do="update">Update ${esc(cur.name)}</button>`) + `<button data-do="rename">Rename</button><button data-do="delete">Delete</button>` : '');
  drawCover();
}
function coverText() {
  const L = lights.layers;
  if (lights.holding) return '';
  if (L.away) return auto.off ? 'Lights are turned off from the tray.' : 'Lights are off while you are away.';
  if (live.mode !== 'off') return `${live.mode === 'music' ? 'Music sync' : 'Screen match'} is controlling ${zoneList(cfg[live.mode].zones) || 'no lights'}.`;
  if (L.mic) return `The ${zone(cfg.mic.zone).name.toLowerCase()} shows that your microphone is muted.`;
  if (L.app) return `The preset for ${auto.app} is showing.`;
  return '';
}
function drawCover() {
  const t = coverText(); $('cover').hidden = !t; $('cover').textContent = t && t + ' Changes you make here show when it ends.';
  $('now').textContent = t || (auto.isNight() ? 'Night dimming starts when you leave this window.' : 'Your own lighting is showing.');
}
$('zone').onclick = e => { const b = e.target.closest('[data-z]'); if (b) { zid = b.dataset.z; drawLight(); } };
$('stage').onclick = e => { zid = e.target.closest('.logo') ? 'logo' : e.target.closest('.k') ? 'back' : 'side'; drawLight(); };
const setLight = (f, v) => lights.set(zid, f, v).catch(fail);
for (const f of ['fx', 'bright', 'speed']) $(f).oninput = e => setLight(f, +e.target.value);
{
  const pad = $('pad'), c255 = n => Math.round(clamp(n, 0, 255)), color = c => setLight('color', c), cur = () => lights.base[zid].color;
  const point = e => { const b = pad.getBoundingClientRect(); color([c255((e.clientX - b.left) / b.width * 255), c255(255 - (e.clientY - b.top) / b.height * 255)]); };
  pad.onpointerdown = e => { if (e.button) return; pad.setPointerCapture(e.pointerId); point(e); };
  pad.onpointermove = e => { if (pad.hasPointerCapture(e.pointerId)) point(e); };
  pad.onkeydown = e => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!d) return;
    e.preventDefault(); const n = e.shiftKey ? 16 : 3, [h, s] = cur(); color([(h + d[0] * n + 256) % 256, c255(s + d[1] * n)]);
  };
  $('dots').onclick = e => { const b = e.target.closest('button'); if (b) color([+b.dataset.h, +b.dataset.s]); };
  $('hex').oninput = () => { const c = $('hex').value.replace('#', '').length === 6 && fromHex($('hex').value, cur()[0]); if (c) color(c); };
  $('hex').onchange = () => { const c = fromHex($('hex').value, cur()[0]); if (c) color(c); else say('Type a color like #FF8800'); $('hex').value = css(cur()).toUpperCase(); };
  $('hex').onkeydown = e => { if (e.key === 'Enter') $('hex').blur(); };
}
$('save').onclick = () => act(async () => { await lights.save(); say('Lighting saved to the keyboard'); });
$('revert').onclick = () => { lights.setAll(lights.saved).catch(fail); };

function askName(title, value = '') {
  $('ask-title').textContent = title; $('ask-value').value = value; $('ask').returnValue = ''; $('ask').showModal(); $('ask-value').select();
  return new Promise(ok => { $('ask').onclose = () => ok($('ask').returnValue === 'ok' && $('ask-value').value.trim()); });
}
function usePreset(id) {
  const p = cfg.presets.find(p => p.id === id); if (!p || !lights.base) return;
  sweep = performance.now() + 150;   // the new colors run across the keyboard; sliders skip this, they have to follow the hand
  cfg.current = id; lights.setAll(p.light).catch(fail);
}
function presetsChanged() { persist(); drawLight(); drawAuto(); drawTray(); }
$('presets').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.p) return usePreset(b.dataset.p);
  const i = cfg.presets.findIndex(p => p.id === cfg.current), cur = cfg.presets[i];
  if (b.dataset.do === 'new') { const name = await askName('Preset name'); if (!name) return; const p = { id: crypto.randomUUID(), name, light: clone(lights.base) }; cfg.presets.push(p); cfg.current = p.id; }
  else if (b.dataset.do === 'rename') { const name = await askName('Preset name', cur.name); if (!name) return; cur.name = name; }
  else if (b.dataset.do === 'update') { const old = cur.light; cur.light = clone(lights.base); say(`${cur.name} updated`, () => { cur.light = old; presetsChanged(); auto.tick(); }); }
  else { cfg.presets.splice(i, 1); cfg.current = null; say(`${cur.name} deleted`, () => { cfg.presets.splice(i, 0, cur); cfg.current = cur.id; presetsChanged(); auto.tick(); }); }
  presetsChanged(); auto.tick();
};

/* ---------- live effects ---------- */
function zoneChecks(id, get) {
  $(id).insertAdjacentHTML('beforeend', ZONES.map(z => `<label class="check"><input type="checkbox" value="${z.id}"> ${z.name}</label>`).join(''));
  $(id).onchange = () => { get().zones = [...$(id).querySelectorAll('input:checked')].map(i => i.value); persist(); drawCover(); };
}
zoneChecks('m-zones', () => cfg.music); zoneChecks('s-zones', () => cfg.screen);
function drawLive() {
  $('music-go').textContent = live.mode === 'music' ? 'Stop' : 'Start'; $('screen-go').textContent = live.mode === 'screen' ? 'Stop' : 'Start';
  for (const k of ['source', 'style', 'color', 'gain', 'floor']) $('m-' + k).value = cfg.music[k];
  $('m-gainv').textContent = cfg.music.gain; $('m-floorv').textContent = cfg.music.floor + '%';
  fillSliders(); $('m-color-row').hidden = cfg.music.style === 'beat' || cfg.music.style === 'flow';
  $('s-bright').value = cfg.screen.bright; $('resume').checked = cfg.live.resume;
  for (const [id, c] of [['m-zones', cfg.music], ['s-zones', cfg.screen]]) for (const i of $(id).querySelectorAll('input')) i.checked = c.zones.includes(i.value);
  drawCover();
}
for (const k of ['source', 'style', 'color', 'gain', 'floor']) $('m-' + k).oninput = e => { cfg.music[k] = e.target.type === 'range' ? +e.target.value : e.target.value; persist(); drawLive(); if (k === 'source' && live.mode === 'music') host.live('music'); };
$('s-bright').onchange = e => { cfg.screen.bright = e.target.value; persist(); };
$('resume').onchange = e => { cfg.live.resume = e.target.checked; persist(); };
for (const mode of ['music', 'screen']) $(mode + '-go').onclick = () => live.mode === mode ? live.stop() : host.live(mode);
setInterval(() => {
  if (page !== 'live' || document.hidden) return;
  $('meter').style.transform = `scaleX(${live.mode === 'music' ? live.level : 0})`;
  $('screen-color').style.background = live.mode === 'screen' && live.color ? css(live.color) : '';
}, 50);
live.onchange = () => { drawLive(); drawTray(); auto.tick(); };

/* ---------- automation ---------- */
$('mic-zone').innerHTML = ZONES.map(z => `<option value="${z.id}">${z.name}</option>`).join('');
function drawAuto() {
  $('rules-on').checked = cfg.rules.on; $('night-on').checked = cfg.night.on; $('mic-on').checked = cfg.mic.on;
  $('rules').innerHTML = cfg.rules.list.map((r, i) => `<div><b>${esc(r.app)}</b><span>${esc(cfg.presets.find(p => p.id === r.preset)?.name ?? 'Deleted preset')}</span><button data-i="${i}" aria-label="Remove ${esc(r.app)}">Remove</button></div>`).join('');
  const keep = $('rule-preset').value; $('rule-preset').innerHTML = cfg.presets.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join(''); if (cfg.presets.some(p => p.id === keep)) $('rule-preset').value = keep;
  $('night-from').value = cfg.night.from; $('night-to').value = cfg.night.to; $('night-level').value = cfg.night.level; $('night-levelv').textContent = cfg.night.level + '%';
  $('away-lock').checked = cfg.away.lock; $('away-idle').checked = cfg.away.idle; $('away-min').value = cfg.away.minutes;
  $('mic-zone').value = cfg.mic.zone; $('mic-color').value = css(cfg.mic.color); $('t-min').value = cfg.timer.minutes; $('t-color').value = css(cfg.timer.color);
  fillSliders(); drawTimer();
}
function drawTimer() {
  const s = Math.ceil((auto.timerEnd - Date.now()) / 1000);
  $('t-go').textContent = auto.timerEnd ? 'Stop timer' : 'Start timer';
  $('t-left').textContent = auto.timerEnd ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, 0)} left` : '';
}
const setAuto = (id, group, key, read) => { $(id).onchange = e => { const v = read(e.target); if (v !== null) cfg[group][key] = v; persist(); drawAuto(); auto.watch(page === 'auto'); auto.tick(); }; };
const checked = t => t.checked, text = t => t.value || null, num = t => t.checkValidity() && t.value ? Math.round(+t.value) : null, color = t => fromHex(t.value, 0) ?? [0, 0];
setAuto('rules-on', 'rules', 'on', checked); setAuto('night-on', 'night', 'on', checked); setAuto('night-from', 'night', 'from', text); setAuto('night-to', 'night', 'to', text); setAuto('night-level', 'night', 'level', num);
setAuto('away-lock', 'away', 'lock', checked); setAuto('away-idle', 'away', 'idle', checked); setAuto('away-min', 'away', 'minutes', num);
setAuto('mic-on', 'mic', 'on', checked); setAuto('mic-zone', 'mic', 'zone', text); setAuto('mic-color', 'mic', 'color', color); setAuto('t-min', 'timer', 'minutes', num); setAuto('t-color', 'timer', 'color', color);
$('night-level').oninput = e => { $('night-levelv').textContent = e.target.value + '%'; };
$('rule-form').onsubmit = e => {
  e.preventDefault(); const app = $('rule-app').value.trim().replace(/\.exe$/i, ''), preset = $('rule-preset').value;
  if (!app || !preset) return say('Enter an app name and choose a preset');
  cfg.rules.list = [...cfg.rules.list.filter(r => r.app.toLowerCase() !== app.toLowerCase()), { app, preset }]; cfg.rules.on = true;
  $('rule-app').value = ''; persist(); drawAuto(); auto.watch(true); auto.tick();
};
$('rules').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { cfg.rules.list.splice(+b.dataset.i, 1); persist(); drawAuto(); auto.tick(); } };
$('rule-app').onfocus = () => { $('apps').innerHTML = [...auto.seen].sort().map(a => `<option value="${esc(a)}">`).join(''); };
$('t-go').onclick = () => auto.timerEnd ? auto.stopTimer() : auto.startTimer(cfg.timer.minutes);
$('t-try').onclick = () => auto.flash(cfg.timer.color, 4);
auto.onchange = () => { drawCover(); drawTimer(); drawTray(); };
setInterval(() => { if (auto.timerEnd && page === 'auto') drawTimer(); }, 500);
setInterval(() => auto.tick(), 15000);

/* ---------- keys ---------- */
let map = [], layer = 0, sel = null, mods = 0, undo = [], capturing = false, shownGroup = GROUPS[0].name;
const at = (l, r, c) => (l * ROWS + r) * COLS + c;
async function readMap() {
  const b = await readBlock(0x12, CELLS * 2);
  return Array.from({ length: CELLS }, (_, i) => b[i * 2] << 8 | b[i * 2 + 1]);
}
async function writeKeys(changes) {
  const done = [];
  try {
    for (const [i, code] of changes) {
      const cell = i % (ROWS * COLS);
      await send([5, Math.floor(i / (ROWS * COLS)), Math.floor(cell / COLS), cell % COLS, code >> 8, code & 255], 6);
      done.push([i, map[i]]); map[i] = code;
    }
  } finally { drawKeys(); }
  return done.reverse();
}
$('layers').innerHTML = ['Windows', 'Mac', 'Windows + Fn', 'Mac + Fn'].map((n, i) => `<button data-l="${i}">${n}</button>`).join('');
function drawKeys() {
  if (!map.length) return;
  paintBoard($('preview'), 'div', (r, c) => ({ text: legend(0, r, c) }));
  paintBoard($('board'), 'button', (r, c) => { const i = at(layer, r, c), n = label(map[i]); return { text: legend(layer, r, c), attr: { 'data-i': i, title: n, 'aria-label': n, 'aria-pressed': i === sel } }; });
  draw3d();
  pressed($('layers').children, b => +b.dataset.l === layer);
  $('picker').hidden = sel === null; $('hint').hidden = sel !== null;
  if (sel !== null) $('picked').textContent = 'Selected: ' + (label(map[sel]));
  $('undo').disabled = !undo.length || !dev;
}
function drawPicker() {
  const q = $('search').value.trim().toLowerCase();
  $('groups').innerHTML = GROUPS.map(g => `<button data-g="${esc(g.name)}" aria-pressed="${!q && g.name === shownGroup}">${esc(g.name)}</button>`).join('');
  $('mods').innerHTML = '<span>Together with</span>' + MODS.map(([b, n]) => `<button data-m="${b}" aria-pressed="${!!(mods & b)}">${n}</button>`).join('');
  const codes = q ? [...new Set(GROUPS.flatMap(g => g.codes))].filter(c => NAMES[c].toLowerCase().includes(q)) : GROUPS.find(g => g.name === shownGroup).codes;
  $('keys').innerHTML = codes.map(c => `<button data-c="${c}">${esc(NAMES[c])}</button>`).join('') || '<p>No matching keys</p>';
}
function assign(code) {
  if (sel === null) return;
  if (mods && code >= 4 && code <= 0xE7) code |= mods;
  if (map[sel] === code) return;
  const i = sel;
  act(async () => { undo.push(await writeKeys([[i, code]])); drawKeys(); say('Key changed to ' + label(code)); });
}
$('board').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { sel = +b.dataset.i === sel ? null : +b.dataset.i; stopCapture(); drawKeys(); } };
$('layers').onclick = e => { const b = e.target.closest('[data-l]'); if (b) { if (sel !== null) sel += (+b.dataset.l - layer) * ROWS * COLS; layer = +b.dataset.l; drawKeys(); } };
$('mods').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { mods ^= +b.dataset.m; drawPicker(); } };
$('groups').onclick = e => { const b = e.target.closest('[data-g]'); if (b) { shownGroup = b.dataset.g; $('search').value = ''; drawPicker(); } };
$('keys').onclick = e => { const b = e.target.closest('[data-c]'); if (b) assign(+b.dataset.c); };
$('search').oninput = drawPicker;
$('undo').onclick = () => act(async () => { const u = undo.at(-1); if (!u) return; await writeKeys(u); undo.pop(); drawKeys(); say('Undone'); });
const stopCapture = () => { capturing = false; $('capture').textContent = 'Press a key to assign'; };
$('capture').onclick = () => { if (capturing) return stopCapture(); capturing = true; $('capture').textContent = 'Waiting for a key'; };

/* ---------- macros ---------- */
let mac = 0, step = null, rec = null;
const stepText = s => s.text !== undefined ? `“${s.text}”` : s.wait !== undefined ? `Wait ${s.wait} ms` : s.tap ? label(s.tap) : s.down ? `Hold ${label(s.down)}` : `Release ${label(s.up)}`;
$('mac-tap').innerHTML = GROUPS.filter(g => g.codes.some(c => c >= 4 && c <= 0xE7)).map(g => `<optgroup label="${esc(g.name)}">${g.codes.filter(c => c >= 4 && c <= 0xE7).map(c => `<option value="${c}">${esc(NAMES[c])}</option>`).join('')}</optgroup>`).join('');
function drawMacros() {
  if (!macros.size) return;
  const used = encodeMacros(macros.list).length, steps = macros.list[mac], dirty = JSON.stringify(macros.list) !== JSON.stringify(macros.stored);
  $('mac-size').textContent = `${used} of ${macros.size} bytes used, shared by all macros.` + (used > macros.size ? ' Shorten a macro to save.' : dirty ? ' Changes are not saved yet.' : '');
  $('mac-list').innerHTML = macros.list.map((m, i) => `<button data-n="${i}" ${i === mac ? 'aria-current="true"' : ''}><b>Macro ${i + 1}</b><span>${esc(m.map(stepText).join(', ') || 'Empty')}</span></button>`).join('');
  $('mac-name').textContent = 'Macro ' + (mac + 1);
  $('mac-steps').innerHTML = steps.map((s, i) => `<button data-s="${i}" aria-pressed="${i === step}">${esc(stepText(s))}</button>`).join('') + (step === null ? '' : '<button data-del>Remove step</button>') || `<p>${rec ? 'Press the keys now.' : 'No steps yet.'}</p>`;
  host.keep?.(dirty || !!rec);
  $('mac-save').disabled = !dirty || used > macros.size || !!rec; $('mac-revert').disabled = !dirty || !!rec; $('mac-clear').disabled = !steps.length;
  $('mac-rec').textContent = rec ? 'Stop recording' : 'Record keys';
}
function addStep(s) { const l = macros.list[mac], i = step === null ? l.length : step + 1; l.splice(i, 0, s); if (step !== null) step = i; drawMacros(); }
$('mac-list').onclick = e => { const b = e.target.closest('[data-n]'); if (b) { rec = null; mac = +b.dataset.n; step = null; drawMacros(); } };
$('mac-steps').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.s === undefined) { macros.list[mac].splice(step, 1); step = null; } else step = +b.dataset.s === step ? null : +b.dataset.s;
  drawMacros();
};
$('mac-text-form').onsubmit = e => { e.preventDefault(); const t = $('mac-text').value; if (!t) return; if (!typeable(t)) return say('Macros can only type plain English letters, numbers and symbols'); addStep({ text: t }); $('mac-text').value = ''; };
$('mac-tap-form').onsubmit = e => { e.preventDefault(); addStep({ tap: +$('mac-tap').value }); };
$('mac-wait-form').onsubmit = e => { e.preventDefault(); if ($('mac-wait').value) addStep({ wait: +$('mac-wait').value }); };
$('mac-clear').onclick = () => { const n = mac, old = macros.list[n]; macros.list[n] = []; step = null; drawMacros(); say(`Macro ${n + 1} cleared`, () => { macros.list[n] = old; drawMacros(); }); };
$('mac-revert').onclick = () => { macros.list = clone(macros.stored); step = null; drawMacros(); };
$('mac-save').onclick = () => act(async () => { step = null; await writeMacros(macros.list); drawMacros(); say('Macros saved to the keyboard'); });
$('mac-key').onclick = () => { shownGroup = 'Macros'; $('search').value = ''; drawPicker(); go('map'); say(`Select a key, then choose Macro ${mac + 1}`); };
$('mac-rec').onclick = () => {
  if (!rec) { rec = { last: 0, held: new Set() }; step = null; $('mac-rec').blur(); return drawMacros(); }
  for (const k of rec.held) macros.list[mac].push({ up: k });                          // never leave a key held down
  rec = null; drawMacros();
};
function record(e) {
  const k = CODES[e.code]; if (!k || e.repeat) return;
  const l = macros.list[mac], isDown = e.type === 'keydown';
  if (!isDown && !rec.held.has(k)) return;
  if ($('mac-timing').checked && rec.last && e.timeStamp - rec.last > 20) l.push({ wait: Math.min(9999, Math.round(e.timeStamp - rec.last)) });
  rec.last = e.timeStamp;
  if (isDown) { rec.held.add(k); l.push({ down: k }); }
  else { rec.held.delete(k); if (l.at(-1)?.down === k) l.splice(-1, 1, { tap: k }); else l.push({ up: k }); }
  drawMacros();
}

/* ---------- key test ---------- */
const test = { on: false, down: new Set(), seen: new Set(), up: {}, twice: {} };
const TWICE_MS = 45;   // no one double-taps a key this fast, so it is the switch
function drawTest() {
  const count = BOARD.filter(([, , , r, c]) => test.seen.has(r * COLS + c)).length, bad = Object.entries(test.twice);
  $('test-go').textContent = test.on ? 'Stop test' : 'Start test';
  $('test-text').textContent = test.on ? `Press every key once. ${count} of ${BOARD.length} keys worked so far. Shortcuts are paused, so use the mouse to stop.` : count ? `${count} of ${BOARD.length} keys worked.` : 'Find keys that do not respond or that type twice.';
  paintBoard($('tester'), 'div', (r, c) => { const i = r * COLS + c; return { text: legend(0, r, c), cls: { down: test.down.has(i), seen: test.seen.has(i), twice: !!test.twice[map[at(0, r, c)]] } }; });
  if (page === 'test') draw3d();
  $('test-bad').textContent = bad.length ? `Typed twice from one press: ${bad.map(([k, n]) => `${label(+k)} (${n})`).join(', ')}. Try cleaning or swapping the switch.` : '';
}
async function runTest() {
  try {
    while (test.on && dev) {
      const r = await send([2, 3, 0], 2), now = new Set();
      for (let y = 0; y < ROWS; y++) { const bits = r[3 + y * 2] << 8 | r[4 + y * 2]; for (let c = 0; c < COLS; c++) if (bits >> c & 1) now.add(y * COLS + c); }
      if (now.size !== test.down.size || [...now].some(k => !test.down.has(k))) { test.down = now; for (const k of now) test.seen.add(k); drawTest(); }
      await sleep(12);
    }
  } catch (e) { fail(e); }
  test.on = false; test.down = new Set(); drawTest();
}
function testKey(e) {
  const k = CODES[e.code]; if (!k || e.repeat) return;
  if (e.type === 'keyup') test.up[k] = e.timeStamp;
  else if (e.timeStamp - (test.up[k] ?? -1e9) < TWICE_MS) { test.twice[k] = (test.twice[k] ?? 0) + 1; drawTest(); }
}
$('test-go').onclick = () => { test.on = !test.on; $('test-go').blur(); drawTest(); if (test.on) runTest(); };
$('test-reset').onclick = () => { test.seen.clear(); test.twice = {}; test.up = {}; drawTest(); };

for (const type of ['keydown', 'keyup']) addEventListener(type, e => {
  if (rec) { e.preventDefault(); e.stopPropagation(); return record(e); }
  if (test.on) { e.preventDefault(); e.stopPropagation(); return testKey(e); }
  if (!capturing || type === 'keyup') return;
  e.preventDefault(); e.stopPropagation(); stopCapture(); if (CODES[e.code]) assign(CODES[e.code]); else say('That key cannot be captured. Pick it from the list.');
}, true);

/* ---------- settings and backup ---------- */
$('login').onchange = async e => { $('login').checked = await host.login(e.target.checked); };
$('to-tray').onchange = e => { cfg.closeToTray = e.target.checked; persist(); };
const PORTABLE = ['presets', 'rules', 'night', 'away', 'mic', 'timer', 'music', 'screen'];
$('backup').onclick = () => {
  const a = document.createElement('a'), d = new Date();
  const data = { device: 'Impact 80', version: 2, keymap: map, lighting: lights.base, macros: encodeMacros(macros.stored), settings: Object.fromEntries(PORTABLE.map(k => [k, cfg[k]])) };
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `impact80-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, 0)}-${String(d.getDate()).padStart(2, 0)}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('restore').onclick = () => $('file').click();
const hhmm = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s), hs = c => Array.isArray(c) && c.length === 2 && c.every(v => int(v, 255)), ids = l => Array.isArray(l) && l.every(i => zone(i));
const goodSettings = s => s && Array.isArray(s.presets) && s.presets.every(p => typeof p.id === 'string' && /^[\w-]+$/.test(p.id) && typeof p.name === 'string' && goodLight(p.light)) && Array.isArray(s.rules?.list) && s.rules.list.every(r => typeof r.app === 'string' && typeof r.preset === 'string')
  && hhmm(s.night?.from) && hhmm(s.night.to) && int(s.night.level, 100) && int(s.away?.minutes, 240) && zone(s.mic?.zone) && hs(s.mic.color) && int(s.timer?.minutes, 600) && hs(s.timer.color) && ids(s.music?.zones) && int(s.music.gain, 10) && int(s.music.floor, 100) && ids(s.screen?.zones);
async function restoreBackup(b) {
  if (!(b?.device === 'Impact 80' && Array.isArray(b.keymap) && b.keymap.length === CELLS && b.keymap.every(c => int(c, 0xFFFF)) && goodLight(b.lighting))) throw new Error('That file is not an Impact 80 backup');
  const v2 = b.version === 2;
  if (v2 && !(goodSettings(b.settings) && Array.isArray(b.macros) && b.macros.length <= macros.size && b.macros.every(c => int(c, 255)))) throw new Error('That backup is damaged');
  const diff = b.keymap.map((c, i) => [i, c]).filter(([i, c]) => map[i] !== c);
  if (diff.length) undo.push(await writeKeys(diff));
  if (v2) { await writeMacros(decodeMacros(b.macros, macros.stored.length)); const s = mergeSettings(b.settings); for (const k of PORTABLE) cfg[k] = s[k]; persist(); }
  await lights.setAll(b.lighting); drawAll(); auto.watch(page === 'auto'); auto.tick();
  say(`Restored ${diff.length} changed keys and your lighting. Save the lighting to keep it on the keyboard.`);
}
$('file').onchange = async () => {
  const f = $('file').files[0]; $('file').value = ''; if (!f) return;
  let b; try { b = JSON.parse(await f.text()); } catch { return say('That file is not a backup'); }
  act(() => restoreBackup(b));
};

/* ---------- shell ---------- */
function drawTray() {
  const s = { presets: cfg.presets.map(({ id, name }) => ({ id, name })), live: live.mode, off: auto.off }, j = JSON.stringify(s);
  if (j !== drawTray.last) { drawTray.last = j; host.tray(s); }
}
function drawAll() { drawLight(); drawLive(); drawAuto(); drawKeys(); drawPicker(); drawMacros(); drawTest(); $('to-tray').checked = cfg.closeToTray; drawTray(); }
function go(p) {
  page = p; stopCapture(); test.on = false; if (rec) $('mac-rec').click();
  pressed($('nav').querySelectorAll('button'), b => b.dataset.page === p, 'aria-current');
  for (const s of document.querySelectorAll('main>section')) s.hidden = s.id !== (lights.sent || p === 'settings' || p === 'auto' ? p : 'intro');
  $('nav').querySelector('[aria-current]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  auto.watch(p === 'auto'); drawAll();
}
$('nav').onclick = e => { const b = e.target.closest('[data-page]'); if (b) go(b.dataset.page); };
$('backup').disabled = $('restore').disabled = true;
function connected(on, text) { $('conn').textContent = text; $('backup').disabled = $('restore').disabled = !on; go(page); }

