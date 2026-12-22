// Closes and reopens the window many times while music sync runs. Stores nothing on the keyboard.
import { launch, sleep } from './cdp.mjs'; import { execFileSync } from 'node:child_process';
const [exe, data] = process.argv.slice(2), args = [`--user-data-dir=${data}`, '--unload-after=2'], t = Date.now(); let bad = 0, n = 0;
const pages = async () => { try { return (await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(1500) })).json()).filter(p => p.type === 'page').length; } catch { return 0; } };
const first = await launch(exe, args); let a = first; const start = await a.js('return T.read()'); await a.js(`await host.live('music')`);
const quick = c => Promise.race([a.js(c), sleep(2000).then(() => 'NO ANSWER')]);
while (Date.now() - t < 55000) {
  n++;
  execFileSync('taskkill', ['/PID', String(first.proc.pid)], { stdio: 'ignore' }); await sleep(2900);
  if (await pages()) bad++;
  a.close(); a = await launch(exe, args); if (a.ready !== 'Connected') console.log(`#${n} reopened as`, a.ready);
}
// Unsaved macros must keep the closed window, and it may go once they are undone.
const close = async () => { execFileSync('taskkill', ['/PID', String(first.proc.pid)], { stdio: 'ignore' }); await sleep(3200); };
await a.js(`go('macro');addStep({text:'not saved'})`); await close(); const held = await pages(); a.close(); a = await launch(exe, args);
console.log('unsaved macro keeps the window:', held === 1 && await a.js(`return JSON.stringify(macros.list).includes('not saved')`)); await a.js(`macros.list=clone(macros.stored);drawMacros()`); await close(); console.log('then it unloads:', await pages() === 0); a.close(); a = await launch(exe, args);
console.log(`${n} times closed, ${bad} times still loaded`); await quick('await live.stop();await sleep(300)'); console.log('lighting same:', await quick('return T.read()') === start, 'errors', a.errors);
a.js('host.quitReady()'); await Promise.race([first.exited, sleep(4000)]); if (first.proc.exitCode === null) { console.log('did not quit'); execFileSync('taskkill', ['/PID', String(first.proc.pid), '/T', '/F'], { stdio: 'ignore' }); } process.exit(0);
