import { spawn } from 'node:child_process'; import fs from 'node:fs';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function launch(exe, args, port = 9333) {
  const t0 = Date.now(), proc = spawn(exe, [...args, `--remote-debugging-port=${port}`], { stdio: 'ignore' });
  let page; while (!page && Date.now() - t0 < 45000) { await sleep(100); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p => p.type === 'page' && p.url.includes('index.html')); } catch {} }
  if (!page) throw new Error('window did not open');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let n = 0; const wait = {}, errors = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) wait[d.id]?.(d); else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text); else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push(d.params.entry.text); };
  const cdp = (method, params = {}) => new Promise(r => { wait[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); setTimeout(() => r({ result: { result: { value: 'TIMEOUT' } } }), 30000); });
  const js = async code => { const r = await cdp('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result?.exceptionDetails ? 'ERR ' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
  await cdp('Runtime.enable'); await cdp('Log.enable');
  const shot = async f => fs.writeFileSync(f, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  const ready = await js(`for(let i=0;i<80&&!(document.readyState==='complete'&&typeof lights!=='undefined'&&lights.sent&&!lights.busy);i++)await new Promise(r=>setTimeout(r,100));return $('conn').textContent`);
  const quit = async () => { js(`auto; host; (window.__q=1)`); await cdp('Browser.close').catch(() => {}); };
  return { proc, js, cdp, shot, errors, ready, ms: Date.now() - t0, close: () => ws.close(), exited: new Promise(r => proc.on('exit', r)) };
}
let bad = 0; export const ok = (name, pass, info = '') => { if (!pass) bad++; console.log(pass ? 'PASS' : 'FAIL', name, info); }; export const done = () => { console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0); };

