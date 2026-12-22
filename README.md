# Impact 80 customizer

A Windows app for the PMOKEY / WOBKEY Impact 80 keyboard running its VIA firmware, connected by USB.

- Lighting for the backlight, logo and side lights, with presets
- Music sync and screen color match
- Automation: a preset per app, night dimming, lights off when away, a muted-microphone light, a timer
- Key remapping on all four layers, with undo
- Macro recorder and editor
- Key test for dead or double-typing switches
- Backup and restore

Effects and automation only change the lights temporarily. Your own lighting comes back when they end, and only "Save to keyboard" writes lighting to the keyboard's permanent memory.

This is an unofficial project. It supports only the Impact 80 (USB ID 36B0:309F) with VIA protocol 12.

## Build

Needs Node.js, and Windows for the small C# helper.

```powershell
cd app
npm install
npm run build
```

The installer is written to `app/dist`. It is not signed, so Windows may show a warning.

## Tests

The tests drive the built app on a real, connected keyboard. They put the lighting, keys and macros back afterwards, but `lights.mjs` also saves the current lighting to the keyboard, and `features.mjs` ends with an empty macro memory, so back up first.

```powershell
node tests/beat.cjs tests/beat.wav
node tests/lights.mjs "app/dist/win-unpacked/Impact 80 customizer.exe" --test-run tests/data
node tests/features.mjs "app/dist/win-unpacked/Impact 80 customizer.exe" --test-run tests/data
node tests/bench.mjs electron "app/dist/win-unpacked/Impact 80 customizer.exe" tests/data
```

`impact80.html` is an earlier single-page version that runs in Chrome or Edge without installing anything. `test-bridge.ps1` serves that page for testing.
