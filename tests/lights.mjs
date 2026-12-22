import { launch, ok, done, sleep } from './cdp.mjs'; import fs from 'node:fs';
const [exe, app, data] = process.argv.slice(2), args = [app, `--user-data-dir=${data}`];
let a = await launch(exe, args); console.log('ready:', a.ready, a.ms, 'ms');
const dev = `JSON.stringify(Object.fromEntries(await (async()=>{const o=[];for(const z of ZONES)o.push([z.id,await readZone(z)]);return o})()))`;
const start = await a.js(`return ${dev}`); console.log('keyboard:', start);
if (!start || start.startsWith('ERR')) { console.log(a.errors); process.exit(1); }
const J = s => JSON.parse(s), eq = async (x, name) => { const now = await a.js(`await lights.kick();return ${dev}`); ok(name, now === x, now === x ? '' : now); };
await eq(start, 'connecting changes nothing');
// user picks a color, then overlapping layers begin and end in a mixed order
const red = `{back:{fx:1,bright:100,color:[0,255]},logo:{fx:5,bright:50,color:[0,255]},side:{fx:5,bright:50,color:[0,255]}}`, blue = red.replaceAll('[0,255]', '[170,255]');
const mid = J(await a.js(`await lights.layer('app',${red});await lights.layer('live',${blue});return ${dev}`)); ok('higher layer wins', mid.back.color[0] === 170 && mid.logo.fx === 5, JSON.stringify(mid.back));
const m2 = J(await a.js(`await lights.layer('app',null);await lights.layer('away',true);return ${dev}`)); ok('away turns every light off', m2.back.bright === 0 && m2.logo.bright === 0 && m2.side.bright === 0);
const m3 = J(await a.js(`lights.dim=.5;await lights.layer('away',false);return ${dev}`)); ok('dimming halves brightness', Math.abs(m3.back.bright - 50) <= 1, m3.back.bright);
await a.js(`lights.dim=1;await lights.layer('live',null)`); await eq(start, 'layers end in mixed order, exact restore');
await a.js(`const p=[];for(let i=0;i<40;i++){p.push(lights.layer(['app','live','mic'][i%3],i%2?${red}:null));if(i%5==0)await sleep(3)}lights.layers={};await Promise.allSettled(p)`); await eq(start, 'rapid overlapping changes, exact restore');
ok('covering flag cleared', await a.js(`return cfg.covering`) === false);
// save during an effect
const log = J(await a.js(`await lights.layer('live',${blue});const real=send,l=[];const d=dev,o=d.sendReport.bind(d);d.sendReport=(i,b)=>{l.push([performance.now(),...b.slice(0,6)]);return o(i,b)};await lights.save();const at=performance.now();const s=${dev};await sleep(5400);delete d.sendReport;return JSON.stringify({s,resumed:(l.filter(x=>x[1]===7&&x[0]>at)[0]?.[0]-at)|0,saves:l.filter(x=>x[1]===9).map(x=>x[2])})`));
ok('save during effect stores the user lighting', log.s === start && log.saves.join() === '3,2,4', `effect resumed after ${log.resumed} ms`); ok('effect waits for the keyboard to finish storing', log.resumed > 4500);
// kill mid-override
console.log('killing the app during an effect'); a.close();
const { execFileSync } = await import('node:child_process'); execFileSync('taskkill', ['/PID', String(a.proc.pid), '/T', '/F'], { stdio: 'ignore' }); await sleep(1500);
ok('settings remember the borrowed lights', JSON.parse(fs.readFileSync(data + '/settings.json')).covering === true);
a = await launch(exe, args); await eq(start, 'after a crash the user lighting returns');
ok('covering flag cleared after recovery', await a.js(`return cfg.covering`) === false);
// logo off is remembered although the keyboard reports the old effect
await a.js(`await lights.set('logo','fx',0);await lights.layer('live',${blue});await lights.layer('live',null)`);
ok('logo stays off after an effect', await a.js(`return lights.sent.logo.fx===0&&lights.base.logo.fx===0`));
await a.js(`await persistNow();location.reload()`).catch(() => {}); await sleep(2500);
ok('logo off survives a restart', await a.js(`return lights.base.logo.fx`) === 0);
await a.js(`await lights.setAll(${start});await lights.kick()`); await eq(start, 'user lighting back at the end');
console.log('page errors:', a.errors.length ? a.errors : 'none');
await a.js(`lights.layer('live',${blue});await sleep(200)`);
fs.writeFileSync(data + '/start.json', start);
execFileSync('taskkill', ['/PID', String(a.proc.pid)], { stdio: 'ignore' }); // closing the window must only hide it
await sleep(800); ok('closing the window keeps the app running', await a.js(`return document.hidden!==undefined`) === true);
a.js(`await live.stop(true);await lights.release();await persistNow();host.quitReady()`); await Promise.race([a.exited, sleep(5000).then(() => ok('app quits', false))]); 
a = await launch(exe, args); await eq(start, 'quit during an effect restored the lighting');
a.js(`host.quitReady()`); await Promise.race([a.exited, sleep(4000)]); done();
