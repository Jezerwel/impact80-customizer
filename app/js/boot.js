/* Start-up: finds the keyboard, loads the settings and answers the main program. */
async function open(d) {
  if (dev) return;
  try {
    $('conn').textContent = 'Reading keyboard';
    if (!d.opened) await d.open();
    dev = d; d.addEventListener('inputreport', onReport);
    const v = await send([1], 1);
    if ((v[1] << 8 | v[2]) !== 12) throw new Error('This keyboard firmware is not supported');
    map = await readMap(); undo = []; sel = null; await readMacros();
    await lights.attach(); connected(true, 'Connected');
  } catch (e) { d.removeEventListener('inputreport', onReport); dev = null; lights.sent = null; connected(false, 'Not connected'); say('Could not connect: ' + e.message); }
}
async function find() { const d = (await navigator.hid.getDevices()).find(usable); if (d) await open(d); return !!d; }
$('connect').onclick = async () => {
  if (await find()) return;
  const d = (await navigator.hid.requestDevice({ filters: [{ vendorId: VID, productId: PID, usagePage: 0xFF60, usage: 0x61 }] }).catch(() => [])).find(usable);
  if (d) open(d); else say('The keyboard was not found. Check the cable and USB mode.');
};
navigator.hid.addEventListener('disconnect', e => { if (e.device === dev) { dev.removeEventListener('inputreport', onReport); dev = null; lights.sent = null; connected(false, 'Not connected'); } });
navigator.hid.addEventListener('connect', e => { if (usable(e.device)) open(e.device); });
lights.onchange = drawLight;
addEventListener('focus', () => { auto.tick(); lights.check = true; lights.kick().catch(() => {}); });
addEventListener('blur', () => auto.tick());

(async () => {
  cfg = mergeSettings(await host.load()); if (!goodSettings(cfg)) cfg = { ...clone(DEFAULTS), base: goodLight(cfg.base) ? cfg.base : null, covering: cfg.covering === true };
  host.on(async (type, value) => {
    if (type === 'preset') usePreset(value);
    else if (type === 'live-stop') live.stop();
    else if (type === 'told-tray') { cfg.toldTray = true; persist(); }
    else if (type === 'quit') { await live.stop(true); await lights.release().catch(() => {}); await persistNow(); host.quitReady(); }
    else auto.event(type, value);
  });
  $('login').checked = await host.login();
  const resume = cfg.live.resume && cfg.live.mode; cfg.live.mode = 'off';
  go('light'); auto.watch(false); await find(); auto.tick();
  if (resume && resume !== 'off') host.live(resume);
})();
