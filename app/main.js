const { app, BrowserWindow, Menu, Notification, Tray, desktopCapturer, ipcMain, nativeImage, powerMonitor, screen, session } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const NAME = 'Impact 80 customizer';
const ICON = path.join(__dirname, 'icon.png');
const HELPER = app.isPackaged ? path.join(process.resourcesPath, 'helper.exe') : path.join(__dirname, 'helper.exe');
const LOGIN = { args: ['--hidden'] };
const isKeyboard = d => d && d.vendorId === 0x36B0 && d.productId === 0x309F;
let win, tray, helper, settings = {}, trayState = { presets: [], live: 'off', off: false }, quitting = false;

/* ---------- settings file ---------- */
const file = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(file(), 'utf8')) ?? {}; }
  catch (e) { if (e.code !== 'ENOENT') try { fs.renameSync(file(), file() + '.bad'); } catch {} settings = {}; }
}
function saveSettings(s) {
  settings = s;
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify(s, null, 1));
  fs.renameSync(file() + '.tmp', file());
}

/* ---------- window and tray ---------- */
const tell = (type, value) => { if (win && !win.isDestroyed()) win.webContents.send('event', type, value); };
function show() { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
// Screen and sound capture must start from a user action, so main starts it on the page's behalf.
const startLive = mode => win.webContents.executeJavaScript(`live.start(${JSON.stringify(mode)})`, true);
function drawTray() {
  const live = (label, mode) => ({ label, type: 'checkbox', checked: trayState.live === mode, click: () => trayState.live === mode ? tell('live-stop') : startLive(mode) });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open', click: show },
    { type: 'separator' },
    ...trayState.presets.map(p => ({ label: p.name.replace(/&/g, '&&'), click: () => tell('preset', p.id) })),
    { type: 'separator' },
    live('Music sync', 'music'), live('Screen match', 'screen'),
    { label: 'Lights off', type: 'checkbox', checked: trayState.off, click: () => tell('off', !trayState.off) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 720, minHeight: 560, title: NAME, icon: ICON, autoHideMenuBar: true,
    show: !process.argv.includes('--hidden'),
    // Effects have to keep running while the window is hidden.
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.removeMenu();
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('close', e => {
    if (quitting) return;
    e.preventDefault();
    if (settings.closeToTray === false) return app.quit();
    win.hide();
    if (!settings.toldTray) { settings.toldTray = true; tell('told-tray'); notify('Still running', 'Your lighting effects keep working. Use the tray icon to open or quit.'); }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}
function notify(title, body) { const n = new Notification({ title, body, icon: ICON }); n.on('click', show); n.show(); }

/* ---------- things the page cannot see: active app, microphone mute, lock, idle ---------- */
function watch(on) {
  if (!on) { helper?.stdin.end(); helper = null; return; }
  if (helper) return;
  const me = helper = spawn(HELPER, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let rest = '';
  me.stdout.on('data', d => {
    const lines = (rest + d).split(/\r?\n/); rest = lines.pop();
    for (const l of lines) { const [type, value] = l.split('\t'); if (type === 'app' || type === 'mic') tell(type, value); }
  });
  me.stdin.on('error', () => {});
  me.on('error', () => { if (helper === me) helper = null; tell('watch-failed'); });
  me.on('exit', () => { if (helper === me) { helper = null; tell('watch-failed'); } });
}
function watchPresence() {
  let idle = false;
  powerMonitor.on('lock-screen', () => tell('locked', true));
  powerMonitor.on('unlock-screen', () => tell('locked', false));
  setInterval(() => {
    const now = powerMonitor.getSystemIdleTime() >= (settings.away?.minutes ?? 10) * 60;
    if (now !== idle) tell('idle', idle = now);
  }, 2000);
}

/* ---------- requests from the page ---------- */
function handle(name, fn) {
  ipcMain.handle(name, (e, ...args) => { if (e.sender !== win?.webContents) throw new Error('Unknown sender'); return fn(...args); });
}
handle('load', () => settings);
handle('save', s => { if (s && typeof s === 'object') saveSettings(s); });
handle('tray', s => { trayState = s; drawTray(); });
handle('watch', on => watch(!!on));
handle('live', mode => startLive(mode === 'screen' ? 'screen' : 'music'));
handle('notify', (title, body) => notify(String(title), String(body)));
handle('login', on => {
  if (typeof on === 'boolean') app.setLoginItemSettings({ ...LOGIN, openAtLogin: on });
  return app.getLoginItemSettings(LOGIN).openAtLogin;
});
handle('quit-ready', () => { quitting = true; watch(false); app.exit(0); });

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId('local.impact80.customizer');
  app.on('second-instance', () => { if (win) show(); });
  // The page puts the user's lighting back first, then answers with quit-ready.
  app.on('before-quit', e => { if (quitting || !win) return; e.preventDefault(); tell('quit'); setTimeout(() => app.exit(0), 3000); });
  app.whenReady().then(() => {
    loadSettings();
    const s = session.defaultSession, allowed = ['hid', 'media', 'display-capture'];
    // Only the bundled page runs here, and it may use only this keyboard, sound input and the screen.
    s.setPermissionCheckHandler((_, permission) => allowed.includes(permission));
    s.setPermissionRequestHandler((_, permission, done) => done(allowed.includes(permission)));
    s.setDevicePermissionHandler(d => d.deviceType === 'hid' && isKeyboard(d.device));
    s.on('select-hid-device', (event, details, done) => { event.preventDefault(); done(details.deviceList.find(isKeyboard)?.deviceId); });
    s.setDisplayMediaRequestHandler(async (req, done) => {
      const all = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const main = all.find(x => x.display_id === String(screen.getPrimaryDisplay().id)) ?? all[0];
      done(main ? { video: main, ...(req.audioRequested && { audio: 'loopback' }) } : null);
    });
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32, quality: 'best' }));
    tray.setToolTip(NAME); tray.on('click', show); drawTray();
    createWindow(); watchPresence();
  });
}
