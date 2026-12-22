/* Start-up: loads the settings, then follows the keyboard's connection as the Rust program reports it. */
let linking = false, lastProblem = '';
async function link(s) {
  if (s.problem && s.problem !== lastProblem) say('Could not connect: ' + s.problem);
  lastProblem = s.problem;
  if (!s.connected) { if (dev) { dev = null; lights.sent = null; connected(false, 'Not connected'); } return; }
  if (dev || linking) return;
  linking = true;
  try {
    $('conn').textContent = 'Reading keyboard';
    dev = {};
    macros.size = s.macros[1];
    const [keys, bytes] = await Promise.all([readMap(), readMacroBytes()]);
    map = keys; undo = []; sel = null;
    macros.stored = decodeMacros(bytes, s.macros[0]); macros.list = clone(macros.stored);
    lights.sent = {}; connected(true, 'Connected');
  } catch (e) { dev = null; lights.sent = null; connected(false, 'Not connected'); say('Could not connect: ' + e.message); }
  finally { linking = false; }
}
$('connect').onclick = async () => { await call('connect'); setTimeout(() => { if (!dev) say('The keyboard was not found. Check the cable and USB mode.'); }, 300); };
lights.onchange = drawLight;
addEventListener('focus', () => call('focus', true));
addEventListener('blur', () => call('focus', false));
document.addEventListener('visibilitychange', () => auto.watch());

(async () => {
  const early = listeners.state; let state; listeners.state = s => { state = s; };
  const loaded = await call('load');
  cfg = mergeSettings(loaded); if (!goodSettings(cfg)) cfg = { ...clone(DEFAULTS), base: goodLight(cfg.base) ? cfg.base : null, covering: cfg.covering === true };
  await persist();
  listeners.state = early; if (state) early(state);
  if (!dev) go('light');
  post('ready');
  if (document.hasFocus()) call('focus', true);
  $('login').checked = await host.login();
})();
