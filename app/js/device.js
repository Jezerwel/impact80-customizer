/* Connection to the keyboard (VIA protocol 12) and the settings in use. */
let dev = null, waiting = null, chain = Promise.resolve();
function onReport(e) {
  if (!waiting) return;
  const r = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
  // Another app (such as a VIA tab) can also trigger replies, so match on the command we sent.
  if (r[0] === 0xFF) waiting.no(new Error('The keyboard rejected the command'));
  else if (waiting.head.every((b, i) => r[i] === b)) waiting.ok(r);
}
// One command at a time; resolves with the reply whose first `match` bytes repeat the command.
function send(bytes, match) {
  const run = () => new Promise((ok, no) => {
    if (!dev) return no(new Error('Keyboard not connected'));
    const t = setTimeout(() => no(new Error('The keyboard did not answer')), 1000);
    waiting = { head: bytes.slice(0, match), ok: r => { clearTimeout(t); ok(r); }, no: e => { clearTimeout(t); no(e); } };
    const buf = new Uint8Array(32); buf.set(bytes);
    dev.sendReport(0, buf).catch(waiting.no);
  }).finally(() => { waiting = null; });
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
// Reads a block of keyboard memory 28 bytes at a time.
async function readBlock(command, size) {
  const out = [];
  for (let o = 0; o < size; o += 28) { const n = Math.min(28, size - o), r = await send([command, o >> 8, o & 255, n], 4); out.push(...r.slice(4, 4 + n)); }
  return out;
}
const usable = d => d.vendorId === VID && d.productId === PID && d.collections.some(c => c.usagePage === 0xFF60 && c.usage === 0x61);

/* ---------- settings ---------- */
let cfg = clone(DEFAULTS), saveTimer = 0;
const persistNow = () => { clearTimeout(saveTimer); return host.save(clone(cfg)); };
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persistNow, 300); };
