// Same measurements for either version, from outside where possible.
// usage: node bench.mjs <label> <exe> <data dir> <probe exe> speed|load|tray|hidden
import { launch, sleep } from './cdp.mjs'; import fs from 'node:fs'; import { spawn, execFileSync, execFile } from 'node:child_process';
const [label, exe, data, probe, part] = process.argv.slice(2), S = import.meta.dirname, args = [`--user-data-dir=${data}`, `--trace=${data}-bench.txt`];
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2); };
const stat = a => ({ median: q(a, .5), p95: q(a, .95), max: q(a, 1), n: a.length });
const quit = async a => { a.js(`await live.stop(true);await lights.release();await persistNow();host.quitReady()`); await Promise.race([a.exited, sleep(4000)]); a.close();
  // The page crashed, so ask through a new one. Otherwise the program keeps the keyboard and spoils the next measurement.
  if (a.proc.exitCode === null) { const b = await launch(exe, args); b.js(`await live.stop(true);await lights.release();await persistNow();host.quitReady()`); await Promise.race([a.exited, sleep(4000)]); b.close(); if (a.proc.exitCode === null) throw new Error('the app did not quit'); throw new Error('the page crashed, measure this part again'); }
  await sleep(700); };
// Whole process tree: private memory in MB and processor seconds used so far.
const tree = pid => JSON.parse(execFileSync('pwsh', ['-NoProfile', '-Command', `$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId;$ids=@(${pid});do{$n=$ids.Count;$ids=@($ids+($all|?{$_.ParentProcessId -in $ids}).ProcessId|sort -Unique)}while($ids.Count -gt $n);$p=@(Get-Process -Id $ids -EA 0);@{procs=$p.Count;mb=($p|measure PrivateMemorySize64 -Sum).Sum/1MB;ws=($p|measure WorkingSet64 -Sum).Sum/1MB;cpu=($p|measure CPU -Sum).Sum}|ConvertTo-Json -Compress`]).toString());
const load = async (pid, ms) => { const x = tree(pid), t = performance.now(); await sleep(ms); const y = tree(pid); return { procs: y.procs, mb: Math.round(y.mb), workingSetMb: Math.round(y.ws), cpuPercentOfOneCore: +((y.cpu - x.cpu) / (performance.now() - t) * 1e5).toFixed(1) }; };
const file = `${S}/bench-${label}.json`, out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : { label };
let a;
if (part === 'speed') {
  const ready = [];
  for (let i = 0; i < 10; i++) { if (a) await quit(a); a = await launch(exe, args); if (a.ready !== 'Connected') throw new Error('not connected: ' + a.ready); ready.push(a.ms); }
  out.startToConnectedMs = stat(ready.slice(1));   // the first start only warms the disk cache
  // One command and its answer, then a color change as a slider sends it.
  out.commandMs = stat(JSON.parse(await a.js(`const o=[];for(let i=0;i<500;i++){const t=performance.now();await send([8,3,1],3);o.push(performance.now()-t)}return JSON.stringify(o)`)));
  out.lightChangeMs = stat(JSON.parse(await a.js(`const o=[];for(let i=0;i<300;i++){const t=performance.now();await lights.layer('live',{back:{color:[i%256,255]}});o.push(performance.now()-t)}await lights.layer('live',null);return JSON.stringify(o)`)));
  await a.js(`cfg.music.style='pulse';persist();await host.live('music');await sleep(500)`);
  out.musicReaction = JSON.parse(await new Promise((r, no) => execFile(probe, (e, o) => e ? no(e) : r(o))));
  await a.js(`await live.stop()`);
} else if (part === 'load') {
  a = await launch(exe, args); await sleep(3000);
  out.windowOpen = await load(a.proc.pid, 6000);
  await a.js(`await host.live('music');await sleep(500)`);
  const p = spawn('pwsh', ['-NoProfile', '-Command', `$p=[Media.SoundPlayer]::new('${S}/beat.wav');$p.PlayLooping();Start-Sleep 12`], { stdio: 'ignore' }); await sleep(1500);
  out.music = await load(a.proc.pid, 6000); p.kill(); await a.js(`await live.stop();await host.live('screen');await sleep(500)`);
  out.screen = await load(a.proc.pid, 6000); await a.js(`await live.stop()`);
} else if (part === 'tray') {
  // Closed to the tray for a minute, first idle, then with music sync. The page may be gone by then.
  a = await launch(exe, args); await a.js(`await host.live('music')`);
  execFileSync('taskkill', ['/PID', String(a.proc.pid)], { stdio: 'ignore' }); await sleep(64000);
  const p = spawn('pwsh', ['-NoProfile', '-Command', `$p=[Media.SoundPlayer]::new('${S}/beat.wav');$p.PlayLooping();Start-Sleep 12`], { stdio: 'ignore' }); await sleep(1500);
  out.trayMusic = await load(a.proc.pid, 6000); p.kill();
  const b = await launch(exe, args); await b.js(`await live.stop()`); a.js = b.js;
}
if (a) { await quit(a); await sleep(4000); }
if (part === 'tray' || part === 'hidden') {
  // Started with Windows: hidden from the beginning.
  const h = spawn(exe, [...args, '--hidden', '--remote-debugging-port=9333'], { stdio: 'ignore' }); await sleep(8000); out.trayFromStart = await load(h.pid, 5000);
  const b = await launch(exe, args); b.js(`host.quitReady()`); await sleep(2500); if (h.exitCode === null) execFileSync('taskkill', ['/PID', String(h.pid), '/T', '/F'], { stdio: 'ignore' });
}
fs.writeFileSync(file, JSON.stringify(out, null, 1)); console.log(JSON.stringify(out)); process.exit(0);
