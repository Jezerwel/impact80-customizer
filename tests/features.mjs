import { launch, ok, done, sleep } from './cdp.mjs'; import fs from 'node:fs'; import { spawn, execFileSync } from 'node:child_process';
const [exe, , data] = process.argv.slice(2), S = import.meta.dirname; const a = await launch(exe, [`--user-data-dir=${data}`]); console.log('ready:', a.ready, a.ms, 'ms');
const js = async c => { const r = await a.js(c); if (typeof r === 'string' && r.startsWith('ERR')) { console.log('  script error:', r); } return r; };
const dev = `JSON.stringify(Object.fromEntries(await (async()=>{const o=[];for(const z of ZONES)o.push([z.id,await readZone(z)]);return o})()))`;
const start = await js(`return ${dev}`), J = JSON.parse;
const same = async n => { const x = await js(`await lights.kick();return ${dev}`); ok(n, x === start, x === start ? '' : x); };
const click = s => js(`document.querySelector(${JSON.stringify(s)}).click();await sleep(250)`);

// presets through the page
await click('[data-p=night]'); let v = J(await js(`return ${dev}`)); ok('Night preset reaches the keyboard', v.back.bright === 30 && v.back.color[0] === 8 && v.logo.bright === 0);
await click('#revert'); await same('Discard returns the saved lighting');
await click('[data-do=new]'); await js(`$('ask-value').value='Mine <b>';document.querySelector('#ask .main').click();await sleep(250)`); ok('new preset saved and shown as plain text', await js(`return $('presets').textContent.includes('Mine <b>')`));
await click('[data-do=delete]'); ok('preset deleted, undo offered', await js(`const n=cfg.presets.length;document.querySelector('#toast button').click();return n===3&&cfg.presets.length===4`)); await click('[data-do=delete]');
// keys
const cell = await js(`go('map');const i=at(0,0,13);window._i=i;return map[i]`);
await js(`document.querySelector('#board [data-i="'+window._i+'"]').click();[...document.querySelectorAll('#groups button')].find(b=>b.textContent==='Function keys').click();document.querySelector('#keys [data-c="104"]').click();await sleep(300)`);
ok('key change stored on the keyboard', (await js(`return (await readMap())[window._i]`)) === 104); await click('#undo'); ok('key undo', (await js(`return (await readMap())[window._i]`)) === cell);
// macros
const macrosBefore = await js(`return JSON.stringify(await readMacroBytes())`);
const mac = J(await js(`go('macro');$('mac-text').value='Hi, Impact 80!';$('mac-text-form').requestSubmit();$('mac-wait').value=250;$('mac-wait-form').requestSubmit();$('mac-tap').value=0x28;$('mac-tap-form').requestSubmit();document.querySelector('#mac-list [data-n="15"]').click();$('mac-rec').click();return JSON.stringify(1)`));
const key = (type, code, k) => a.cdp('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
await a.cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'ControlLeft', key: 'Control', windowsVirtualKeyCode: 17 }); await key('keyDown', 'KeyC', 'c'); await key('keyUp', 'KeyC', 'c'); await a.cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'ControlLeft', key: 'Control', windowsVirtualKeyCode: 17 });
ok('recorded Ctrl+C', (await js(`$('mac-rec').click();return JSON.stringify(macros.list[15])`)) === '[{"down":224},{"tap":6},{"up":224}]', await js(`return $('mac-steps').textContent`));
await a.shot(S + '/s-macro.png'); await click('#mac-save'); await sleep(900);
const back = J(await js(`return JSON.stringify(decodeMacros(await readMacroBytes(),16))`)); ok('macros read back from the keyboard exactly', JSON.stringify(back[0]) === '[{"text":"Hi, Impact 80!"},{"wait":250},{"tap":40}]' && back[15].length === 3 && back.slice(1, 15).every(m => !m.length), JSON.stringify(back[0]));
ok('too-long macro cannot be saved', await js(`macros.list[1]=[{text:'x'.repeat(400)}];drawMacros();const d=$('mac-save').disabled;$('mac-revert').click();return d`));
// backup and restore, with macros, then put the original macros back
ok('backup restores macros and lighting', await js(`let j;const o=URL.createObjectURL;URL.createObjectURL=b=>{j=b.text();return 'blob:x'};const c=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=()=>{};$('backup').click();URL.createObjectURL=o;HTMLAnchorElement.prototype.click=c;const b=JSON.parse(await j);await writeMacros(Array.from({length:16},()=>[]));await restoreBackup(b);return macros.stored[0].length===3&&sameLight(lights.base,b.lighting)`) === true);
ok('damaged backups are refused', await js(`let n=0;for(const b of [{},{device:'Impact 80',keymap:[1]},{device:'Impact 80',version:2,keymap:map,lighting:lights.base,macros:[999],settings:{}}])try{await restoreBackup(b)}catch{n++}return n`) === 3);
await js(`await writeMacros(Array.from({length:16},()=>[]))`); ok('macro memory back to its original state', (await js(`return JSON.stringify(await readMacroBytes())`)) === macrosBefore);
// key test: polling, and double-press detection from two presses 10 ms apart
await click('[data-page=test]'); await click('#test-go'); await key('keyDown', 'KeyG', 'g'); await key('keyUp', 'KeyG', 'g'); await key('keyDown', 'KeyG', 'g'); await key('keyUp', 'KeyG', 'g'); await sleep(200);
ok('key test runs and spots a double press', await js(`return test.on&&/G .1./.test($('test-bad').textContent)`)); await a.shot(S + '/s-test.png'); await click('#test-go');
// automation
await js(`auto.event('mic','1');cfg.mic.on=true;auto.tick();await sleep(150)`); v = J(await js(`return ${dev}`)); ok('muted microphone turns the logo red', v.logo.fx === 5 && v.logo.color[0] === 0 && v.back.fx === J(start).back.fx); await js(`cfg.mic.on=false;auto.tick();await sleep(150)`); await same('microphone light ends');
await js(`cfg.away.lock=true;auto.event('locked',true);await sleep(150)`); v = J(await js(`return ${dev}`)); ok('locking turns lights off', v.back.bright + v.logo.bright + v.side.bright === 0); await js(`auto.event('locked',false);cfg.away.lock=false;await sleep(150)`); await same('unlocking brings them back');
ok('idle time is detected by Windows', await js(`cfg.away.idle=true;cfg.away.minutes=0;await persistNow();let r=false;for(let i=0;i<30&&!r;i++){await sleep(100);r=auto.idle&&!!lights.layers.away}cfg.away.minutes=10;cfg.away.idle=false;auto.idle=false;auto.tick();await persistNow();return r`)); await sleep(2300); await same('idle ends');
ok('night hours cross midnight', await js(`cfg.night={on:true,from:'22:00',to:'07:00',level:30};const t=h=>auto.isNight(new Date(2026,0,1,h));const r=[t(23),t(3),t(7),t(12)].join();cfg.night.on=false;return r`) === 'true,true,false,false');
await js(`auto.flash([85,255],3)`); v = J(await js(`await sleep(100);return ${dev}`)); ok('timer flash shows', v.back.color[0] === 85, JSON.stringify(v.back)); await sleep(1800); await same('flash ends');
ok('timer fires', await js(`auto.startTimer(.02);await sleep(1500);const r=!!auto.flashing;await sleep(4500);return r&&!auto.flashing`)); await same('after the timer');
// live effects with the window hidden; a red then blue window covers the screen and is also the foreground app
await js(`cfg.rules={on:true,list:[{app:'pwsh',preset:'gaming'}]};auto.watch(false);auto.tick()`); await click('[data-page=live]');
execFileSync('taskkill', ['/PID', String(a.proc.pid)], { stdio: 'ignore' }); await sleep(500);
const sample = n => js(`const o=[];for(let i=0;i<${n};i++){await sleep(100);const z=await readZone(ZONES[0]);o.push([z.color[0],z.color[1],z.bright,auto.app,z.fx].join('/'))}return o.join(' ')`);
await js(`await host.live('screen');await sleep(600)`); const pw = spawn('pwsh', ['-NoProfile', '-File', S + '/colors.ps1'], { stdio: 'ignore', windowsHide: true }); const seq = await sample(65); const hs = seq.split(' ').map(x => x.split('/'));
ok('screen match turns red, then blue, window hidden', hs.some(x => (+x[0] < 8 || +x[0] > 248) && +x[1] > 200) && hs.some(x => Math.abs(x[0] - 170) < 8 && +x[1] > 200), `hidden=${await js(`return document.hidden`)}`);
await js(`await live.stop()`); await same('screen match ends');
const pw2 = spawn('pwsh', ['-NoProfile', '-File', S + '/colors.ps1'], { stdio: 'ignore' }); const apps = (await sample(60)).split(' ').map(x => x.split('/')); ok('app preset follows the foreground app', apps.some(x => x[3] === 'pwsh' && x[4] === '32'), [...new Set(apps.map(x => x[3] + ':' + x[4]))].join(' ')); await sleep(600); await js(`cfg.rules={on:false,list:[]};auto.tick()`); await same('app preset ends');
await js(`cfg.music.style='split';await host.live('music');await sleep(400)`);
const play = spawn('pwsh', ['-NoProfile', '-Command', `$p=[Media.SoundPlayer]::new('${S}/beat.wav');$p.Play();Start-Sleep 6;$p.Stop()`], { stdio: 'ignore' });
const mus = J(await js(`const o=[];for(let i=0;i<60;i++){await sleep(45);const b=await readZone(ZONES[0]),l=await readZone(ZONES[1]);o.push([b.bright,l.bright])}return JSON.stringify(o)`)); const rng = i => [Math.min(...mus.map(x => x[i])), Math.max(...mus.map(x => x[i]))];
ok('music sync moves keys and logo separately, window hidden', mus.some(x => x[0] - x[1] > 60) && mus.some(x => x[1] - x[0] > 60), `keys ${rng(0)} logo ${rng(1)}`);
await js(`await live.stop();cfg.music.style='pulse'`); play.kill(); await same('music ends');
await same('final state equals the start'); console.log('page errors:', a.errors.length ? a.errors : 'none');
a.js(`cfg=clone(DEFAULTS);cfg.base=clone(lights.base);await persistNow();host.quitReady()`); await Promise.race([a.exited, sleep(4000)]); done();
