// The 3D keyboard, used like a person would. Nothing is stored on the keyboard.
import { launch, sleep, ok, done } from './cdp.mjs'; import fs from 'node:fs';
const [exe, data, out] = process.argv.slice(2), a = await launch(exe, [`--user-data-dir=${data}`]), js = a.js;
ok('connected', a.ready === 'Connected', a.ready);
await a.cdp('Emulation.setDeviceMetricsOverride', { width: 1180, height: 790, deviceScaleFactor: 1.5, mobile: false }); await a.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
const mouse = (type, x, y, buttons = 0) => a.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async (x, y) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await sleep(60); await mouse('mouseReleased', x, y); await sleep(80); };
const center = sel => js(`const b=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]`);
const before = await T();
async function T() { return js('return T.read()'); }
await js(`go('light')`); await sleep(500);
ok('3D is on', await js('return board3d.on&&$("stage").classList.contains("live")'));
ok('starts as the white and green version', await js('return cfg.look') === 'forest');
await a.shot(`${out}/i-real.png`);
let [x, y] = await center('#preview .logo'); await click(x, y); ok('click on the light bar picks the logo', await js('return zid') === 'logo');
await js(`document.querySelectorAll('#preview .k')[40].id='probe'`); [x, y] = await center('#probe'); await click(x, y); ok('click on a cap picks the backlight', await js('return zid') === 'back');
await js(`zid='side'`); await mouse('mousePressed', x, y, 1); for (let i = 1; i <= 12; i++) { await mouse('mouseMoved', x - i * 14, y - i * 2, 1); await sleep(16); } await sleep(300); await a.shot(`${out}/i-turned.png`); await mouse('mouseReleased', x - 168, y - 24); await sleep(700);
ok('turning is not a click', await js('return zid') === 'side'); await a.shot(`${out}/i-back.png`);
// Frame times while the color changes on every frame, and nothing drawn at rest.
const f = JSON.parse(await js(`let n=0;const o=window.requestAnimationFrame;const t=[];let l=performance.now();for(let i=0;i<120;i++){lights.base.back.color=[i*2%256,255];const s=performance.now();drawLight();t.push(performance.now()-s);await new Promise(r=>o(r));}
  const total=(performance.now()-l)/120;await sleep(600);window.requestAnimationFrame=c=>{n++;return o(c)};await sleep(700);window.requestAnimationFrame=o;t.sort((a,b)=>a-b);return JSON.stringify({script:t[60],p95:t[114],frame:total,idle:n})`));
console.log('per color change', JSON.stringify(f)); ok('keeps up with the screen', f.frame < 25 && f.p95 < 8); ok('draws nothing while at rest', f.idle === 0, f.idle);
for (const l of ['black', 'sunset', 'mist']) { [x, y] = await center(`[data-look=${l}]`); await click(x, y); await sleep(250); await a.shot(`${out}/i-${l}.png`); }
ok('version is remembered', await js('return cfg.look') === 'mist'); await js(`cfg.look='forest';persist();drawLight()`);
await js(`go('map');sel=null;drawKeys()`); await sleep(300); let hit = 0; const wrong = [];
for (const i of [0, 12, 30, 45, 60, 75, 86]) { const [kx, ky, want] = await js(`const k=document.querySelectorAll('#board .k')[${i}],b=k.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2,+k.dataset.i]`); await click(kx, ky); const got = await js('return sel'); got === want ? hit++ : wrong.push([i, want, got]); await js('sel=null;drawKeys()'); }
ok('clicking a cap selects that key', hit === 7, JSON.stringify(wrong));
await js(`document.querySelectorAll('#board .k')[45].focus()`); await a.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await sleep(200); ok('keys can be reached with Tab', await js(`return document.activeElement===document.querySelectorAll('#board .k')[46]`)); await a.shot(`${out}/i-focus.png`);
await js(`go('test');for(const [,,,r,c] of BOARD.slice(0,50))test.seen.add(r*COLS+c);test.down.add(3*COLS+5);test.twice[map[at(0,2,3)]]=1;drawTest()`); await sleep(400); await a.shot(`${out}/i-test.png`); await js(`test.seen.clear();test.down.clear();test.twice={};drawTest()`);
await a.cdp('Emulation.setDeviceMetricsOverride', { width: 720, height: 800, deviceScaleFactor: 1.5, mobile: false }); await js(`go('light')`); await sleep(500); await a.shot(`${out}/i-narrow.png`); ok('no sideways scrolling at 720', await js('return document.querySelector("main").scrollWidth<=document.querySelector("main").clientWidth'));
await js('go("light");await lights.setAll(lights.saved);await sleep(400)');
ok('your lighting is untouched', before === await T(), before); ok('no page errors', !a.errors.length, a.errors.join('\n'));
js(`host.quitReady()`); await Promise.race([a.exited, sleep(4000)]); done();
