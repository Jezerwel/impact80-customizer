/* Key names, board geometry and browser key codes. */
const NAMES = { 0: 'None', 1: 'Same as main layer' }, GROUPS = [];
const group = (name, list) => { GROUPS.push({ name, codes: list.map(([c]) => c) }); for (const [c, n] of list) NAMES[c] = n; };
const seq = (start, names) => names.map((n, i) => [start + i, n]);
group('Letters', seq(4, [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']));
group('Numbers and symbols', [...seq(0x1E, [...'1234567890']), ...seq(0x2D, ['-', '=', '[', ']', '\\']), ...seq(0x33, [';', "'", '`', ',', '.', '/'])]);
group('Editing and navigation', [[0x28, 'Enter'], [0x29, 'Esc'], [0x2A, 'Backspace'], [0x2B, 'Tab'], [0x2C, 'Space'], [0x39, 'Caps Lock'], ...seq(0x46, ['Print Screen', 'Scroll Lock', 'Pause', 'Insert', 'Home', 'Page Up', 'Delete', 'End', 'Page Down', 'Right', 'Left', 'Down', 'Up']), [0x65, 'Menu']]);
group('Modifiers', seq(0xE0, ['Left Ctrl', 'Left Shift', 'Left Alt', 'Left Win', 'Right Ctrl', 'Right Shift', 'Right Alt', 'Right Win']));
group('Function keys', [...seq(0x3A, Array.from({ length: 12 }, (_, i) => 'F' + (i + 1))), ...seq(0x68, Array.from({ length: 12 }, (_, i) => 'F' + (i + 13)))]);
group('Numpad', [...seq(0x53, ['Num Lock', 'Num /', 'Num *', 'Num -', 'Num +', 'Num Enter']), ...seq(0x59, [...'1234567890.'].map(n => 'Num ' + n))]);
group('Media and system', [...seq(0xA5, ['Power', 'Sleep', 'Wake', 'Mute', 'Volume up', 'Volume down', 'Next track', 'Previous track', 'Stop', 'Play/Pause', 'Media player', 'Eject', 'Mail', 'Calculator', 'My computer', 'Web search', 'Web home', 'Web back', 'Web forward', 'Web stop', 'Web refresh', 'Web favorites', 'Fast forward', 'Rewind', 'Screen brighter', 'Screen dimmer'])]);
group('Backlight', seq(0x7820, ['Light on/off', 'Next effect', 'Previous effect', 'Hue up', 'Hue down', 'Saturation up', 'Saturation down', 'Brightness up', 'Brightness down', 'Speed up', 'Speed down']));
group('Keyboard functions', seq(0x7E00, ['2.4G mode', 'Bluetooth 1', 'Bluetooth 2', 'Bluetooth 3', 'USB mode', 'Battery level', 'Lock Win key', '6-key / N-key', 'Light test', 'Sleep (primary)', 'Sleep (secondary)', 'Debounce', 'LEDs on/off', 'Logo on/off', 'Logo next', 'Logo previous', 'Logo hue up', 'Logo hue down', 'Logo sat. up', 'Logo sat. down', 'Logo brighter', 'Logo dimmer', 'Logo faster', 'Logo slower', 'Side on/off', 'Side next', 'Side previous', 'Side hue up', 'Side hue down', 'Side sat. up', 'Side sat. down', 'Side brighter', 'Side dimmer', 'Side faster', 'Side slower']));
group('Layers', [...seq(0x5220, [0, 1, 2, 3].map(n => 'Hold for layer ' + (n + 1))), ...seq(0x5260, [0, 1, 2, 3].map(n => 'Toggle layer ' + (n + 1)))]);
group('Macros', seq(0x7700, Array.from({ length: 16 }, (_, i) => 'Macro ' + (i + 1))));
group('Other', [[0, 'None'], [1, 'Same as main layer']]);
Object.assign(NAMES, { 0x7C00: 'Firmware mode', 0x7C03: 'Reset settings', 0x32: 'ISO #', 0x64: 'ISO \\' });
const MODS = [[0x100, 'Ctrl'], [0x200, 'Shift'], [0x400, 'Alt'], [0x800, 'Win']];
const SHORT = { 'Print Screen': 'PrtSc', 'Scroll Lock': 'ScrLk', 'Page Up': 'PgUp', 'Page Down': 'PgDn', 'Insert': 'Ins', 'Delete': 'Del', 'Same as main layer': '', 'Bluetooth 1': 'BT 1', 'Bluetooth 2': 'BT 2', 'Bluetooth 3': 'BT 3', 'Brightness up': 'Light up', 'Brightness down': 'Light down', 'Saturation up': 'Sat. up', 'Saturation down': 'Sat. down', 'Calculator': 'Calc', 'Play/Pause': 'Play / Pause', 'Debounce': 'Key delay', 'My computer': 'My PC', 'Hold for layer 3': 'Fn', 'Hold for layer 4': 'Fn' };
function label(c) {
  if (c in NAMES) return NAMES[c];
  if (c > 0xFF && c < 0x2000) { const m = c >> 8; return (m & 16 ? 'Right ' : '') + MODS.filter(([b]) => c & b).map(x => x[1]).join('+') + '+' + (NAMES[c & 255] ?? '?'); }
  return '0x' + c.toString(16).toUpperCase().padStart(4, '0');
}
const LAYER_NAMES = ['Windows', 'Mac', 'Windows + Fn', 'Mac + Fn'];
// Physical keys from the maker's VIA file: [row on board, x, width, matrix row, matrix column]
const BOARD = [];
{
  const line = (y, parts) => { let x = 0; for (const [r, c, n, w = 1, gap = 0] of parts) { x += gap; for (let i = 0; i < n; i++) { BOARD.push([y, x, w, r, c + i]); x += w; } } };
  line(0, [[0, 0, 1], [0, 1, 4, 1, 1], [0, 5, 4, 1, .5], [0, 9, 4, 1, .5], [0, 13, 3, 1, .25]]);
  line(1.25, [[1, 0, 13], [1, 13, 1, 2], [1, 14, 2, 1, .25], [3, 14, 1]]);
  line(2.25, [[2, 0, 1, 1.5], [2, 1, 12], [2, 13, 1, 1.5], [2, 14, 2, 1, .25], [3, 15, 1]]);
  line(3.25, [[3, 0, 1, 1.75], [3, 1, 11], [3, 13, 1, 2.25]]);
  line(4.25, [[4, 0, 1, 2.25], [4, 2, 10], [4, 13, 1, 2.75], [4, 14, 1, 1, 1.25]]);
  line(5.25, [[5, 0, 3, 1.25], [5, 5, 1, 6.25], [5, 9, 4, 1.25], [5, 13, 3, 1, .25]]);
}
const CODES = { Enter: 0x28, Escape: 0x29, Backspace: 0x2A, Tab: 0x2B, Space: 0x2C, Minus: 0x2D, Equal: 0x2E, BracketLeft: 0x2F, BracketRight: 0x30, Backslash: 0x31, Semicolon: 0x33, Quote: 0x34, Backquote: 0x35, Comma: 0x36, Period: 0x37, Slash: 0x38, CapsLock: 0x39, PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49, Home: 0x4A, PageUp: 0x4B, Delete: 0x4C, End: 0x4D, PageDown: 0x4E, ArrowRight: 0x4F, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52, ContextMenu: 0x65, ControlLeft: 0xE0, ShiftLeft: 0xE1, AltLeft: 0xE2, MetaLeft: 0xE3, ControlRight: 0xE4, ShiftRight: 0xE5, AltRight: 0xE6, MetaRight: 0xE7 };
for (let i = 0; i < 26; i++) CODES['Key' + String.fromCharCode(65 + i)] = 4 + i;
for (let i = 0; i < 10; i++) CODES['Digit' + (i + 1) % 10] = 0x1E + i;
for (let i = 1; i <= 12; i++) { CODES['F' + i] = 0x39 + i; CODES['F' + (i + 12)] = 0x67 + i; }
