<div align="center">

<img src="app/icon.png" width="96" alt="">

# Impact 80 customizer

Lighting, keys, macros and live effects for the PMOKEY / WOBKEY Impact 80 keyboard, in one small Windows app written in Rust.

[Features](#features) · [Get started](#get-started) · [Speed](#speed) · [Safety](#what-it-writes-to-your-keyboard) · [Development](#development)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/lighting-dark.png">
  <img src="docs/lighting-light.png" alt="The Lighting page: a 3D model of the keyboard in its current colors, with presets, effect, brightness, speed and a color picker">
</picture>

</div>

## Features

### Your keyboard in 3D

The keyboard on screen shows the lighting as you change it. Drag to turn it, or click the keys, the light bar or the side to pick which light to change. Choose the version you own: Ultra Black, Sunset, Forest or Mist.

### Lights that follow your music and screen

Music sync listens to the sound of your PC or your microphone. The bass can drive the keys while the treble drives the logo and side lights. Screen match gives the keyboard the main color of your display. Both keep running when you close the window.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/live-effects-dark.png">
  <img src="docs/live-effects-light.png" alt="The Live effects page with music sync running">
</picture>

### Lighting that changes by itself

Give each app its own preset, dim the lights at night, and turn them off when you lock the PC. The logo can turn red while your microphone is muted, and a timer flashes every light when it ends.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/automation-dark.png">
  <img src="docs/automation-light.png" alt="The Automation page: presets per app, night dimming, lights off when away, microphone light and timer">
</picture>

### Any key, on every layer

Change any key on the Windows, Mac and Fn layers. Pick from the list, search, or press the key you want. Each change is stored on the keyboard right away and can be undone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/keys-dark.png">
  <img src="docs/keys-light.png" alt="The Keys page with Backspace selected and the media keys to choose from">
</picture>

### Macros

Record keystrokes with or without your timing, or build a macro from text, keys and waits. All 16 macros are stored on the keyboard, so they also work on other computers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/macros-dark.png">
  <img src="docs/macros-light.png" alt="The Macros page showing the steps of the first macro">
</picture>

### And also

- **Key test** finds keys that do not respond or that type twice from one press.
- **Presets** store the backlight, logo and side lights together.
- **Backup** saves your keys, lighting, macros and automation to one file, and restores them.
- **Light and dark** themes follow Windows.

## Get started

You need Windows and an Impact 80 with its **VIA firmware**, connected by USB cable and set to USB mode. Wireless modes cannot be configured.

**[Download the installer](https://github.com/Jezerwel/impact80-customizer/releases/latest/download/Impact80-Customizer-Setup.exe)** (1 MB) and run it. It is not signed, so Windows may show a warning. It replaces version 2 and uses the same settings.
Overlay programs such as RivaTuner Statistics Server (part of MSI Afterburner) can crash the browser engine that draws the window. The app reopens its page when that happens, and your lights keep running. Only macro steps you had not saved are lost.

## What it writes to your keyboard

| You do this | What happens on the keyboard |
| --- | --- |
| Change a color or run an effect | Temporary. Nothing is stored until you choose **Save to keyboard**. |
| Stop an effect, or quit the app | Your own lighting comes back, even if the app was closed by force and opened again. |
| Change a key | Stored right away. **Undo** reverses it. |
| Save macros | Stored, then read back and compared. |

The app never sends the reset or firmware-update commands. It only talks to the Impact 80 (USB ID `36B0:309F`, VIA protocol 12).

## Speed

Version 2 was built with Electron, version 3 with Rust. Both show the same interface and were measured on the same PC and keyboard with `tests/bench.mjs`.

| | Electron (2.0) | Rust (3.0) |
| --- | --- | --- |
| Lights react to a sound | 35 ms | **8 ms** |
| Light updates per second with music sync | 19 | **34** |
| Color change reaches the keyboard | 2 ms | 2 ms |
| Start until the keyboard is connected | **0.71 s** | 0.86 s |
| Memory, closed to the tray with music sync | 386 MB | **60 MB** |
| Memory, started hidden with Windows | 283 MB | **57 MB** |
| Memory, window open | **277 MB** | 296 MB |
| Installer | 107.6 MB | **1.0 MB** |
| Installed size | 310 MB | **1.4 MB** |

Times are medians. Memory is the private memory of all the app's processes. A color change takes 2 ms in both because the USB connection to the keyboard sets that limit. The Rust version opens slightly slower and needs about as much memory while its window is open, because Windows' own browser engine draws the window. One minute after you close the window, that engine is unloaded and only the small Rust program keeps running.

## Build it yourself

You need [Rust](https://rust-lang.org/tools/install) and [Node.js](https://nodejs.org), which is used only to make the installer. No C++ build tools are needed.

```powershell
git clone https://github.com/Jezerwel/impact80-customizer.git
cd impact80-customizer/rust
npm ci
./build.ps1 -Installer
```

The installer is then `rust/dist/Impact80-Customizer-Setup.exe`.

## Development
| Folder | Contents |
| --- | --- |
| `rust/` | The program: keyboard connection, lighting engine, music and screen capture, tray and window. |
| `app/` | The interface, which is built into the program. |
| `tests/` | Checks and a speed test that drive the built app on a real keyboard. |

The earlier JavaScript versions (Electron and a single web page) are deprecated and kept on the [`legacy-js`](https://github.com/Jezerwel/impact80-customizer/tree/legacy-js) branch.

> [!WARNING]
> The tests use your real keyboard. They restore your lighting and keys, but they also save the current lighting and leave the macro memory empty. Make a backup first.

```powershell
node tests/beat.cjs tests/beat.wav
node tests/lights.mjs "rust/dist/app/Impact 80 customizer.exe" --test-run tests/data
node tests/features.mjs "rust/dist/app/Impact 80 customizer.exe" --test-run tests/data
```

## About

This is an unofficial project, not made or endorsed by PMOKEY, WOBKEY or VIA. The screenshots show sample data.
