import { launch, ok, done, sleep } from './cdp.mjs'; import { execFileSync } from 'node:child_process';
const [exe, , data] = process.argv.slice(2), a = await launch(exe, [`--user-data-dir=${data}`]);
const run = () => execFileSync('pwsh', ['-NoProfile', '-Command', `(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').PSObject.Properties | Where-Object Value -match 'Impact 80' | ForEach-Object Value`]).toString().trim();
ok('off by default', await a.js(`return $('login').checked`) === false && !run());
await a.js(`go('settings');$('login').click();await sleep(400)`); const v = run(); ok('switch on registers a hidden start', /Impact 80 customizer\.exe.*--hidden/.test(v), v.replace(/.*Programs/, '...'));
await a.js(`$('login').click();await sleep(400)`); ok('switch off removes it', !run()); 
a.js(`await lights.release();await persistNow();host.quitReady()`); await Promise.race([a.exited, sleep(4000)]); done();
