import { spawn } from 'node:child_process'; import fs from 'node:fs';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function launch(exe, args, port = 9333) {
  const t0 = Date.now(), proc = spawn(exe, [...args, `--remote-debugging-port=${port}`], { stdio: 'ignore' });
  let page; while (!page && Date.now() - t0 < 45000) { await sleep(10); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p => p.type === 'page' && p.url.includes('index.html')); } catch {} }
  if (!page) throw new Error('window did not open');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let n = 0; const wait = {}, errors = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { const w = wait[d.id]; delete wait[d.id]; w?.(d); } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text); else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push(d.params.entry.text); };
  const cdp = (method, params = {}) => new Promise(r => { wait[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); setTimeout(() => { if (wait[id] !== r) return; r({ result: { result: { value: 'TIMEOUT' } } }); stuck(); }, 30000); const id = n; });
  // After a timeout, says whether the page still runs and what it is waiting for.
  const stuck = async () => { const e = `JSON.stringify({visible:document.visibilityState,waiting:typeof pending==='undefined'?null:[...pending.keys()],last:typeof callId==='undefined'?null:callId})`; const r = await Promise.race([cdp('Runtime.evaluate', { expression: e, returnByValue: true }), sleep(3000)]); console.log('TIMED OUT, program exit code', proc.exitCode, 'page:', r?.result?.result?.value ?? 'does not answer'); };
  const js = async code => { const r = await cdp('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result?.exceptionDetails ? 'ERR ' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
  await cdp('Runtime.enable'); await cdp('Log.enable');
  const shot = async f => fs.writeFileSync(f, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  // The page may still be loading when we attach, which drops the first question, so ask in short steps.
  let ready; for (let i = 0; i < 800 && !ready; i++) { ready = await js(`return document.readyState==='complete'&&typeof lights!=='undefined'&&lights.sent&&!lights.busy&&$('conn').textContent!=='Reading keyboard'?$('conn').textContent:''`); if (ready?.startsWith?.('ERR')) ready = ''; if (!ready) await sleep(10); }
  // One way to read the keyboard and stage events, whichever version is running.
  await js(`const rust = typeof call !== 'undefined';
    window.T={ rust,
      zone: async z => { const g = f => send([8, z.ch, f], 3), b = await g(1), e = await g(2), s = await g(3), c = await g(4); return { bright: Math.ceil(b[3] * 160 / z.readMax), fx: e[3], speed: s[3], color: [c[3], c[4]] }; },
      read: async () => { const o = []; for (const z of ZONES) o.push([z.id, await T.zone(z)]); return JSON.stringify(Object.fromEntries(o)); },
      dim: v => { if (rust) return call('layer', 'dim', v); lights.dim = v; return lights.kick(); },
      event: (t, v) => rust ? call('pretend', t, v) : auto.event(t, v),
    };`);
  const quit = async () => { js(`auto; host; (window.__q=1)`); await cdp('Browser.close').catch(() => {}); };
  return { proc, js, cdp, shot, errors, ready, ms: Date.now() - t0, close: () => ws.close(), exited: new Promise(r => proc.on('exit', r)) };
}
let bad = 0; export const ok = (name, pass, info = '') => { if (!pass) bad++; console.log(pass ? 'PASS' : 'FAIL', name, info); }; export const done = () => { console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0); };

