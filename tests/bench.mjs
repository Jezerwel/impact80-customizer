// Same measurements for any build of the app that exposes its page over the DevTools protocol.
// usage: node bench.mjs <label> <exe> <data dir> [starts]
import { launch, sleep } from './cdp.mjs'; import fs from 'node:fs'; import { spawn, execFileSync } from 'node:child_process';
const [label, exe, data, starts = 5] = process.argv.slice(2), S = import.meta.dirname, args = [`--user-data-dir=${data}`];
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2); };
const stat = a => ({ median: q(a, .5), p95: q(a, .95), max: q(a, 1), n: a.length });
const quit = async a => { a.js(`await live.stop(true);await lights.release();await persistNow();host.quitReady()`); await Promise.race([a.exited, sleep(4000)]); a.close(); await sleep(700); };
// Whole process tree: private memory in MB and processor seconds used so far.
const tree = pid => JSON.parse(execFileSync('pwsh', ['-NoProfile', '-Command', `$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId;$ids=@(${pid});do{$n=$ids.Count;$ids=@($ids+($all|?{$_.ParentProcessId -in $ids}).ProcessId|sort -Unique)}while($ids.Count -gt $n);$p=Get-Process -Id $ids -EA 0;@{procs=$p.Count;mb=($p|measure PrivateMemorySize64 -Sum).Sum/1MB;cpu=($p|measure CPU -Sum).Sum}|ConvertTo-Json -Compress`]).toString());
const load = async (a, ms) => { const x = tree(a.proc.pid), t = performance.now(); await sleep(ms); const y = tree(a.proc.pid); return { procs: y.procs, mb: Math.round(y.mb), cpuPercentOfOneCore: +((y.cpu - x.cpu) / (performance.now() - t) * 1e5).toFixed(1) }; };
const out = { label };

const ready = []; let a;
for (let i = 0; i < +starts; i++) { if (a) await quit(a); a = await launch(exe, args); if (a.ready !== 'Connected') throw new Error('not connected: ' + a.ready); ready.push(a.ms); }
out.startToConnectedMs = stat(ready);
// One command and its answer, then a color change as a slider sends it.
out.commandMs = stat(JSON.parse(await a.js(`const o=[];for(let i=0;i<500;i++){const t=performance.now();await send([8,3,1],3);o.push(performance.now()-t)}return JSON.stringify(o)`)));
out.lightChangeMs = stat(JSON.parse(await a.js(`const o=[],b=clone(lights.base);for(let i=0;i<300;i++){const t=performance.now();await lights.layer('live',{back:{color:[i%256,255]}});o.push(performance.now()-t)}await lights.layer('live',null);return JSON.stringify(o)`)));
out.idle = await load(a, 6000);
await a.js(`cfg.music.style='split';await host.live('music');await sleep(500)`);
const p = spawn('pwsh', ['-NoProfile', '-Command', `$p=[Media.SoundPlayer]::new('${S}/beat.wav');$p.PlayLooping();Start-Sleep 9`], { stdio: 'ignore' }); await sleep(1200);
out.music = await load(a, 5000); p.kill(); await a.js(`await live.stop()`);
await a.js(`await host.live('screen');await sleep(500)`); out.screen = await load(a, 5000); await a.js(`await live.stop();cfg.music.style='pulse'`);
await quit(a);
fs.writeFileSync(`${S}/bench-${label}.json`, JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1)); process.exit(0);
