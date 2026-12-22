//! Sound and screen capture. Each runs on its own thread and sends small summaries to the engine.
use crate::engine::Msg;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{mpsc::Sender, Arc};
use std::time::{Duration, Instant};
use windows::core::{Interface, Owned};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

pub const BINS: usize = 512;
const N: usize = BINS * 2;

/// Stops its thread when dropped.
pub struct Capture(Arc<AtomicBool>);
impl Drop for Capture {
    fn drop(&mut self) {
        self.0.store(true, Relaxed);
    }
}

fn spawn(turn: u32, tx: Sender<Msg>, run: fn(u32, &Sender<Msg>, &AtomicBool) -> windows::core::Result<()>, error: &'static str) -> Capture {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    std::thread::spawn(move || {
        unsafe { let _ = CoInitializeEx(None, COINIT_MULTITHREADED); }
        // Capture breaks when the sound device or screen changes, or the PC is locked. Reconnect instead of stopping.
        let (mut failures, mut worked) = (0, false);
        while !flag.load(Relaxed) {
            let began = Instant::now();
            if run(turn, &tx, &flag).is_ok() { break; }
            if began.elapsed() > Duration::from_secs(1) { failures = 0; worked = true } else { failures += 1 }
            if failures == if worked { 600 } else { 3 } { let _ = tx.send(Msg::CaptureFailed(turn, error)); break; }
            std::thread::sleep(Duration::from_millis(500));
        }
    });
    Capture(stop)
}
pub fn sound(turn: u32, mic: bool, tx: Sender<Msg>) -> Capture {
    if mic { spawn(turn, tx, |t, x, s| listen(t, x, s, true), "Could not get the sound") } else { spawn(turn, tx, |t, x, s| listen(t, x, s, false), "Could not get the sound") }
}
pub fn screen(turn: u32, tx: Sender<Msg>) -> Capture {
    spawn(turn, tx, watch_screen, "Could not read the screen")
}

/* ---------- sound ---------- */
fn listen(turn: u32, tx: &Sender<Msg>, stop: &AtomicBool, mic: bool) -> windows::core::Result<()> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = devices.GetDefaultAudioEndpoint(if mic { eCapture } else { eRender }, eConsole)?;
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
        // Ask Windows for mono 48 kHz float, whatever the device uses.
        let format = WAVEFORMATEX { wFormatTag: 3, nChannels: 1, nSamplesPerSec: 48000, nAvgBytesPerSec: 192000, nBlockAlign: 4, wBitsPerSample: 32, cbSize: 0 };
        let flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | if mic { 0 } else { AUDCLNT_STREAMFLAGS_LOOPBACK };
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2_000_000, 0, &format, None)?;
        let ready = Owned::new(CreateEventW(None, false, false, None)?);
        client.SetEventHandle(*ready)?;
        let capture: IAudioCaptureClient = client.GetService()?;
        client.Start()?;
        let (mut recent, mut smooth, fft) = (vec![0f32; N], vec![0f32; BINS], Fft::new());
        let mut last = Instant::now();
        while !stop.load(Relaxed) {
            // Windows signals about every 10 ms while something plays, and not at all in silence.
            WaitForSingleObject(*ready, 40);
            loop {
                let size = capture.GetNextPacketSize()?;
                if size == 0 { break; }
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                let n = frames as usize;
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() { recent.extend(std::iter::repeat_n(0f32, n)); } else { recent.extend_from_slice(std::slice::from_raw_parts(data as *const f32, n)); }
                capture.ReleaseBuffer(frames)?;
            }
            let passed = last.elapsed();
            if passed < Duration::from_millis(18) { continue; }
            last = Instant::now();
            if recent.len() == N { recent.extend(std::iter::repeat_n(0f32, (passed.as_millis() as usize * 48).min(N))); }
            recent.drain(..recent.len() - N);
            if tx.send(Msg::Sound(turn, fft.bins(&recent, &mut smooth, 0.5f32.powf(passed.as_secs_f32() / 0.04)))).is_err() { break; }
        }
        client.Stop()
    }
}

struct Fft { window: Vec<f32>, twiddle: Vec<(f32, f32)> }
impl Fft {
    fn new() -> Self {
        let t = |i: usize, n: usize| 2.0 * std::f32::consts::PI * i as f32 / n as f32;
        Self { window: (0..N).map(|i| 0.42 - 0.5 * t(i, N).cos() + 0.08 * (2.0 * t(i, N)).cos()).collect(), twiddle: (0..N / 2).map(|i| (t(i, N).cos(), -t(i, N).sin())).collect() }
    }
    /// Loudness per frequency band, 0-255 for -100 to -30 dB, the scale browsers use.
    fn bins(&self, x: &[f32], smooth: &mut [f32], keep: f32) -> Box<[u8; BINS]> {
        let bits = N.trailing_zeros();
        let mut a: Vec<(f32, f32)> = (0..N).map(|i| { let j = i.reverse_bits() >> (usize::BITS - bits); (x[j] * self.window[j], 0.0) }).collect();
        let mut len = 2;
        while len <= N {
            for start in (0..N).step_by(len) {
                for k in 0..len / 2 {
                    let (w, p, q) = (self.twiddle[k * N / len], a[start + k], a[start + k + len / 2]);
                    let r = (q.0 * w.0 - q.1 * w.1, q.0 * w.1 + q.1 * w.0);
                    a[start + k] = (p.0 + r.0, p.1 + r.1);
                    a[start + k + len / 2] = (p.0 - r.0, p.1 - r.1);
                }
            }
            len *= 2;
        }
        let mut out = Box::new([0u8; BINS]);
        for i in 0..BINS {
            let v = a[i].0.hypot(a[i].1) / N as f32;
            // Follow a rising sound almost at once and a fading one gently.
            let k = if v > smooth[i] { keep.powi(4) } else { keep };
            smooth[i] = k * smooth[i] + (1.0 - k) * v;
            out[i] = ((20.0 * smooth[i].max(1e-9).log10() + 100.0) / 70.0 * 255.0).clamp(0.0, 255.0) as u8;
        }
        out
    }
}

/* ---------- screen ---------- */
fn primary_output() -> windows::core::Result<(IDXGIAdapter1, IDXGIOutput1)> {
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        let mut a = 0;
        loop {
            let adapter = factory.EnumAdapters1(a)?;
            let mut i = 0;
            while let Ok(output) = adapter.EnumOutputs(i) {
                let r = output.GetDesc()?.DesktopCoordinates;
                if r.left == 0 && r.top == 0 { return Ok((adapter, output.cast()?)); }
                i += 1;
            }
            a += 1;
        }
    }
}
fn watch_screen(turn: u32, tx: &Sender<Msg>, stop: &AtomicBool) -> windows::core::Result<()> {
    unsafe {
        let (adapter, output) = primary_output()?;
        let (mut device, mut ctx) = (None, None);
        D3D11CreateDevice(&adapter, D3D_DRIVER_TYPE_UNKNOWN, Default::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut ctx))?;
        let (device, ctx): (ID3D11Device, ID3D11DeviceContext) = (device.unwrap(), ctx.unwrap());
        let copy = output.DuplicateOutput(&device)?;
        let mode = copy.GetDesc().ModeDesc;
        // The graphics card shrinks the picture; only about 60 by 34 pixels reach the processor.
        let level = (0..12).find(|l| mode.Width >> l <= 64).unwrap_or(0);
        let mut desc = D3D11_TEXTURE2D_DESC { Width: mode.Width, Height: mode.Height, MipLevels: level + 1, ArraySize: 1, Format: DXGI_FORMAT_B8G8R8A8_UNORM, SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_SHADER_RESOURCE.0 | D3D11_BIND_RENDER_TARGET.0) as u32, CPUAccessFlags: 0, MiscFlags: D3D11_RESOURCE_MISC_GENERATE_MIPS.0 as u32 };
        let (mut chain, mut view, mut small) = (None, None, None);
        device.CreateTexture2D(&desc, None, Some(&mut chain))?;
        let chain = chain.unwrap();
        device.CreateShaderResourceView(&chain, None, Some(&mut view))?;
        let view = view.unwrap();
        desc = D3D11_TEXTURE2D_DESC { Width: (mode.Width >> level).max(1), Height: (mode.Height >> level).max(1), MipLevels: 1, Usage: D3D11_USAGE_STAGING, BindFlags: 0, CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32, MiscFlags: 0, ..desc };
        device.CreateTexture2D(&desc, None, Some(&mut small))?;
        let small = small.unwrap();
        let mut goal = None;
        while !stop.load(Relaxed) {
            let (mut info, mut frame) = (DXGI_OUTDUPL_FRAME_INFO::default(), None);
            match copy.AcquireNextFrame(0, &mut info, &mut frame) {
                Ok(()) => {
                    if info.LastPresentTime != 0 || goal.is_none() {
                        let tex: ID3D11Texture2D = frame.unwrap().cast()?;
                        ctx.CopySubresourceRegion(&chain, 0, 0, 0, 0, &tex, 0, None);
                        ctx.GenerateMips(&view);
                        ctx.CopySubresourceRegion(&small, 0, 0, 0, 0, &chain, level, None);
                        let mut m = D3D11_MAPPED_SUBRESOURCE::default();
                        ctx.Map(&small, 0, D3D11_MAP_READ, 0, Some(&mut m))?;
                        let rows = (0..desc.Height as usize).map(|y| std::slice::from_raw_parts((m.pData as *const u8).add(y * m.RowPitch as usize), desc.Width as usize * 4));
                        goal = Some(main_color(rows.flat_map(|r| r.chunks_exact(4))));
                        ctx.Unmap(&small, 0);
                    }
                    copy.ReleaseFrame()?;
                }
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => {}
                Err(e) => return Err(e),
            }
            if let Some(g) = goal { if tx.send(Msg::Screen(turn, g)).is_err() { break; } }
            std::thread::sleep(Duration::from_millis(60));
        }
        Ok(())
    }
}
/// Red, green, blue (0-255) and brightness (0-1). Colorful pixels count more, otherwise most screens average out to gray.
fn main_color<'a>(pixels: impl Iterator<Item = &'a [u8]>) -> [f32; 4] {
    let (mut c, mut total, mut lum, mut n) = ([0f32; 3], 0f32, 0f32, 0f32);
    for p in pixels {
        let (b, g, r) = (p[0] as f32, p[1] as f32, p[2] as f32);
        let hi = r.max(g).max(b);
        let w = 8.0 + hi - r.min(g).min(b);
        c[0] += r * w; c[1] += g * w; c[2] += b * w;
        total += w; lum += hi; n += 1.0;
    }
    [c[0] / total, c[1] / total, c[2] / total, lum / n / 255.0]
}
