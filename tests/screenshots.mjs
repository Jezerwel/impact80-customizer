import { spawn } from 'node:child_process'; import fs from 'node:fs'; import { sleep } from './cdp.mjs';
const [exe, data, out] = process.argv.slice(2), proc = spawn(exe, [`--user-data-dir=${data}`, '--remote-debugging-port=9334'], { stdio: 'ignore' });
let page; for (let i = 0; i < 300 && !page; i++) { await sleep(30); try { page = (await (await fetch('http://127.0.0.1:9334/json')).json()).find(p => p.type === 'page' && p.url.includes('index.html')); } catch {} }
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let n = 0; const w = {}; ws.onmessage = m => { const d = JSON.parse(m.data); w[d.id]?.(d); };
const cdp = (method, params = {}) => new Promise(r => { w[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
const js = async c => { const r = await cdp('Runtime.evaluate', { expression: `(async()=>{${c}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) console.log(r.result.exceptionDetails.exception?.description); return r.result.result?.value; };
await sleep(1200); await js('window.errs=[];addEventListener("error",e=>errs.push(e.message))');
// Sample data in the real interface; nothing is sent to a keyboard.
await js(`
  const names = 'Esc,F1,F2,F3,F4,F5,F6,F7,F8,F9,F10,F11,F12,Print Screen,Scroll Lock,Pause,\`,1,2,3,4,5,6,7,8,9,0,-,=,Backspace,Insert,Home,Page Up,Tab,Q,W,E,R,T,Y,U,I,O,P,[,],\\\\,Delete,End,Page Down,Caps Lock,A,S,D,F,G,H,J,K,L,;,\\',Enter,Left Shift,Z,X,C,V,B,N,M,Comma,.,/,Right Shift,Up,Left Ctrl,Left Win,Left Alt,Space,Right Alt,Hold for layer 3,Menu,Right Ctrl,Left,Down,Right'.split(',').map(n => n === 'Comma' ? ',' : n);
  const code = n => +Object.keys(NAMES).find(k => NAMES[k] === n); map = Array(CELLS).fill(1);
  const sorted = [...BOARD].sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (sorted.length !== names.length) console.log('count', sorted.length, names.length);
  window.miss = []; sorted.forEach(([, , , r, c], i) => { const k = code(names[i]); if (Number.isNaN(k)) miss.push(names[i]); map[at(0, r, c)] = k; });
  dev = {}; lights.sent = {}; macros.size = 338; macros.stored = Array.from({ length: 16 }, () => []);
  macros.stored[0] = [{ text: 'Best regards,' }, { tap: 0x28 }, { wait: 200 }, { down: 0xE0 }, { tap: 22 }, { up: 0xE0 }]; macros.stored[1] = [{ down: 0xE3 }, { down: 0xE1 }, { tap: 22 }, { up: 0xE1 }, { up: 0xE3 }]; macros.stored[2] = [{ text: 'git status' }, { tap: 0x28 }]; macros.list = clone(macros.stored);
  cfg = clone(DEFAULTS); lights.base = clone(cfg.presets[1].light); lights.base.back = { fx: 1, bright: 150, speed: 127, color: [185, 215] }; lights.base.logo = { fx: 5, bright: 160, speed: 1, color: [226, 235] }; lights.base.side = { fx: 1, bright: 150, speed: 2, color: [0, 255] };
  cfg.presets.push({ id: 'violet', name: 'Violet', light: clone(lights.base) }); cfg.current = 'violet'; lights.saved = clone(lights.base);
  cfg.rules = { on: true, list: [{ app: 'chrome', preset: 'work' }, { app: 'steam', preset: 'gaming' }] }; cfg.night.on = true; cfg.away.lock = true; cfg.mic.on = true; cfg.music.style = 'split';
  auto.isNight = () => false; listeners.state = () => {}; connected(true, 'Connected');`);
console.log('unknown names:', await js('return miss.join()'), 'board', await js('return BOARD.length'));
await cdp('Emulation.setScrollbarsHidden', { hidden: true });
await cdp('Emulation.setDeviceMetricsOverride', { width: 1180, height: 790, deviceScaleFactor: 1.6, mobile: false });
for (const theme of ['light', 'dark']) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  for (const p of ['light', 'live', 'auto', 'map', 'macro']) {
    await js(`live.mode=${p === 'live' ? "'music'" : "'off'"};live.level=.72;sel=null;step=null;go('${p}');if('${p}'==='map'){sel=at(0,1,13);shownGroup='Media and system';drawKeys();drawPicker()}$('toast').classList.remove('on');document.activeElement?.blur();await sleep(350)`);
    const name = { light: 'lighting', live: 'live-effects', auto: 'automation', map: 'keys', macro: 'macros' }[p];
    fs.writeFileSync(`${out}/${name}-${theme}.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  }
}
console.log('errors', await js('return (window.errs||[]).join()')); proc.kill(); process.exit(0);
