// Many requests at once: every one must be answered. Uses read-only keyboard commands and a request that touches nothing.
import { launch, sleep } from './cdp.mjs'; import { execFileSync } from 'node:child_process';
const [exe, data] = process.argv.slice(2), a = await launch(exe, [`--user-data-dir=${data}`]);
const quick = code => Promise.race([a.js(code), sleep(3000).then(() => 'NO ANSWER')]);
await a.js(`window.S={reads:0,calls:0,draws:0};const lane=async f=>{while(!S.end)await f()};
 lane(async()=>{await send([8,3,4],3);S.reads++});for(let i=0;i<3;i++)lane(async()=>{await call('view',page);S.calls++});
 lane(async()=>{lights.base.back.color=[S.draws++*3%256,255];drawLight();await sleep(8)})`);
const t = Date.now(); let last = '', same = 0;
while (Date.now() - t < 45000) { await sleep(1000); const r = await quick('return JSON.stringify([S.reads,S.calls,pending.size,[...pending.keys()].map(k=>callId-k)])'); if (r === 'NO ANSWER') { console.log('page froze', Date.now() - t); break; }
  const old = JSON.parse(r)[3].some(k => k > 2000); if (old) { console.log('LOST ANSWER', r); break; } last = r; }
console.log('reads, small calls, waiting:', last, 'draws', await quick('return S.draws')); await quick('S.end=1'); await sleep(500); console.log('left unanswered:', await quick('return pending.size')); console.log('errors', a.errors);
console.log(await quick('return T.read()')); a.js('host.quitReady()'); await Promise.race([a.exited, sleep(4000)]); if (a.proc.exitCode === null) { console.log('did not quit'); execFileSync('taskkill', ['/PID', String(a.proc.pid), '/T', '/F'], { stdio: 'ignore' }); } process.exit(0);
