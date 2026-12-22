/* Macros: the keyboard's shared macro memory, as lists of steps.
   Format: plain characters, 01 01 key = tap, 01 02 key = press, 01 03 key = release, 01 04 digits "|" = wait. Each macro ends in 0. */
const KINDS = [, 'tap', 'down', 'up'];
const macros = { list: [], stored: [], size: 0 };
function decodeMacros(bytes, count) {
  const out = []; let i = 0;
  while (out.length < count) {
    const steps = [];
    for (; i < bytes.length && bytes[i]; i++) {
      if (bytes[i] !== 1) { const c = String.fromCharCode(bytes[i]), last = steps.at(-1); if (last?.text !== undefined) last.text += c; else steps.push({ text: c }); }
      else if (bytes[i + 1] === 4) { let s = ''; for (i += 2; i < bytes.length && bytes[i] && bytes[i] !== 0x7C; i++) s += String.fromCharCode(bytes[i]); steps.push({ wait: +s || 0 }); if (!bytes[i]) break; }
      else { const kind = KINDS[bytes[i + 1]]; if (!kind || !bytes[i + 2]) { i++; continue; } steps.push({ [kind]: bytes[i + 2] }); i += 2; }
    }
    i++; out.push(steps);
  }
  return out;
}
function encodeMacros(list) {
  const out = [];
  for (const steps of list) {
    for (const s of steps) {
      if (s.text !== undefined) out.push(...[...s.text].map(c => c.charCodeAt(0)));
      else if (s.wait !== undefined) out.push(1, 4, ...[...String(clamp(Math.round(s.wait), 1, 9999))].map(c => c.charCodeAt(0)), 0x7C);
      else { const k = KINDS.findIndex(n => n && s[n]); out.push(1, k, s[KINDS[k]]); }
    }
    out.push(0);
  }
  return out;
}
const typeable = t => /^[\t\n\x20-\x7e]*$/.test(t);
async function readMacroBytes() {
  const out = [];
  for (let o = 0; o < macros.size; o += 28) { const n = Math.min(28, macros.size - o), r = await send([0x0E, o >> 8, o & 255, n], 4); out.push(...r.slice(4, 4 + n)); }
  return out;
}
async function readMacros() {
  const count = (await send([0x0C], 1))[1], s = await send([0x0D], 1); macros.size = s[1] << 8 | s[2];
  macros.stored = decodeMacros(await readMacroBytes(), count); macros.list = clone(macros.stored);
}
async function writeMacros(list) {
  const bytes = encodeMacros(list), old = await readMacroBytes(), last = macros.size - 1;
  if (bytes.length > macros.size) throw new Error('The macros are too long for the keyboard');
  while (bytes.length < macros.size) bytes.push(0);
  if (bytes.some((b, i) => b !== old[i])) {
    const put = (o, data) => send([0x0F, o >> 8, o & 255, data.length, ...data], 4);
    // A non-zero last byte tells the keyboard not to play macros until the write is complete.
    await put(last, [1]);
    for (let o = 0; o < last; o += 28) { const part = bytes.slice(o, Math.min(o + 28, last)); if (part.some((b, i) => b !== old[o + i])) await put(o, part); }
    await put(last, [0]);
    const check = await readMacroBytes();
    if (bytes.some((b, i) => b !== check[i])) throw new Error('The keyboard did not store the macros correctly. Save again.');
  }
  macros.stored = decodeMacros(bytes, list.length); macros.list = clone(macros.stored);
}
