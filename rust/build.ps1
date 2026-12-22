# Builds the Rust version and its installer with nothing but Rust and Node.js.
#   .\build.ps1            the program, in dist\app
#   .\build.ps1 -Installer also dist\Impact80-Customizer-Setup.exe
param([switch]$Installer)
$ErrorActionPreference = 'Stop'
$env:CARGO_TERM_COLOR = 'never'
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { "$PSScriptRoot\target" }
function Run($what) { & $what; if ($LASTEXITCODE) { throw "A build step failed with code $LASTEXITCODE" } }

$cargo = Get-Command cargo -ErrorAction SilentlyContinue
if (-not $cargo) { $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; $cargo = Get-Command cargo -ErrorAction SilentlyContinue }
if (-not $cargo) { throw 'Rust is missing. Install it from https://rust-lang.org/tools/install and run this again.' }
if (-not (Test-Path "$PSScriptRoot\node_modules")) { throw 'Run "npm ci" in the rust folder first.' }

Push-Location $PSScriptRoot
try {
    # Rust's own toolchain for Windows has a linker, but its dlltool needs a GNU assembler that it does not include.
    # The small one in dlltool\ does the same job, so no C++ tools are needed.
    $rust = rustc --print sysroot
    $linker = "$rust\lib\rustlib\x86_64-pc-windows-gnu\bin\gcc-ld\ld.lld.exe"
    $env:PATH = "$rust\lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained;$env:PATH"
    $env:RUSTFLAGS = $null
    Run { cargo build --release --manifest-path dlltool\Cargo.toml --target-dir "$target\dlltool" }
    # Rust puts source paths into the program, so the last flag keeps the name of your user folder out of it.
    # Cargo splits this variable on a special character, so folders with spaces are fine.
    $env:CARGO_ENCODED_RUSTFLAGS = "-Cdlltool=$target\dlltool\release\dlltool.exe", "-Clinker=$linker", '-Clinker-flavor=ld', "--remap-path-prefix=$env:USERPROFILE=~" -join [char]0x1f
    Run { cargo build --release }

    Remove-Item dist\app -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force dist\app | Out-Null
    Copy-Item "$target\release\impact80.exe" 'dist\app\Impact 80 customizer.exe'
    $loader = Get-ChildItem "$target\release\build" -Recurse -Filter WebView2Loader.dll | Where-Object { $_.Directory.Name -eq 'x64' } | Select-Object -First 1
    Copy-Item $loader.FullName dist\app
    Run { node label.mjs 'dist\app\Impact 80 customizer.exe' }
    if ($Installer) { Run { node "node_modules\electron-builder\cli.js" --win nsis --x64 --prepackaged dist\app --publish never } }
}
finally { Pop-Location }
