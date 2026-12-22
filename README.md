# Impact 80 customizer, JavaScript version (deprecated)

> [!WARNING]
> This version is no longer developed. Use the [Rust version](https://github.com/Jezerwel/impact80-customizer) on the `main` branch, which has a [ready-made installer](https://github.com/Jezerwel/impact80-customizer/releases/latest).

This branch keeps the earlier Electron app and the single-page version.

| Folder or file | Contents |
| --- | --- |
| `app/` | The Electron app, version 2. |
| `impact80.html` | The single-page version for Chrome and Edge. No installation needed. |
| `test-bridge.ps1` | Test only: serves the single page with a stand-in for the browser's USB access. |
| `tests/` | Checks that drive the built app on a real keyboard. |

## Build it

You need Windows and [Node.js](https://nodejs.org).

```powershell
cd app
npm ci
npm run build
```

The installer is then in `app/dist`. It has the same app ID as the Rust version, so installing one replaces the other.