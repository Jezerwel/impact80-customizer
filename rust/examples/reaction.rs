//! Measures how long the lights take to follow a sound, from outside the app under test.
//! Plays bass hits, notes when each one is really played, and listens to the keyboard's answers to the app's light commands.
use std::sync::{Arc, Mutex};
use std::time::Duration;
use windows::core::{w, PCWSTR};
use windows::Win32::Devices::{DeviceAndDriverInstallation::*, HumanInterfaceDevice::GUID_DEVINTERFACE_HID};
use windows::Win32::Foundation::*;
use windows::Win32::Media::Audio::*;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::Performance::*;

const HITS: usize = 30;

fn now_ms() -> f64 {
    let (mut t, mut f) = (0, 0);
    unsafe { let _ = QueryPerformanceCounter(&mut t); let _ = QueryPerformanceFrequency(&mut f); }
    t as f64 * 1000.0 / f as f64
}
/// Bass hits 700 to 860 ms apart, uneven so they cannot line up with an app's own rhythm.
fn clip() -> Vec<u8> {
    const RATE: usize = 48000;
    let mut starts = vec![RATE];
    for i in 1..HITS { starts.push(starts[i - 1] + RATE * (700 + i * 37 % 160) / 1000) }
    let mut sound = vec![0i16; starts[HITS - 1] + RATE];
    for s in starts { for i in 0..RATE / 2 { let t = i as f32 / RATE as f32; sound[s + i] = (12000.0 * (std::f32::consts::TAU * 110.0 * t).cos() * (-t * 14.0).exp()) as i16; } }
    let bytes = sound.len() as u32 * 2;
    let mut b = b"RIFF".to_vec();
    b.extend((36 + bytes).to_le_bytes()); b.extend(b"WAVEfmt "); b.extend(16u32.to_le_bytes()); b.extend(1u16.to_le_bytes()); b.extend(1u16.to_le_bytes());
    b.extend(48000u32.to_le_bytes()); b.extend(96000u32.to_le_bytes()); b.extend(2u16.to_le_bytes()); b.extend(16u16.to_le_bytes()); b.extend(b"data"); b.extend(bytes.to_le_bytes());
    b.extend(sound.iter().flat_map(|s| s.to_le_bytes()));
    b
}
fn open_keyboard() -> HANDLE {
    unsafe {
        let mut n = 0;
        CM_Get_Device_Interface_List_SizeW(&mut n, &GUID_DEVINTERFACE_HID, PCWSTR::null(), CM_GET_DEVICE_INTERFACE_LIST_PRESENT);
        let mut list = vec![0u16; n as usize];
        CM_Get_Device_Interface_ListW(&GUID_DEVINTERFACE_HID, PCWSTR::null(), &mut list, CM_GET_DEVICE_INTERFACE_LIST_PRESENT);
        let p: Vec<u16> = list.split(|c| *c == 0).find(|p| String::from_utf16_lossy(p).to_lowercase().contains("vid_36b0&pid_309f&mi_01")).expect("keyboard").iter().copied().chain([0]).collect();
        CreateFileW(PCWSTR(p.as_ptr()), GENERIC_READ.0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, Default::default(), None).expect("open")
    }
}
fn main() -> windows::core::Result<()> {
    unsafe {
        let _ = w!("");
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        // Backlight brightness as the keyboard confirms it: time, value.
        let seen = Arc::new(Mutex::new(Vec::<(f64, u8)>::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            let k = open_keyboard();
            let mut b = [0u8; 33];
            while ReadFile(k, Some(&mut b), None, None).is_ok() { if b[1..4] == [7, 3, 1] { log.lock().unwrap().push((now_ms(), b[4])) } }
        });
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let client: IAudioClient = devices.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)?;
        let format = WAVEFORMATEX { wFormatTag: 3, nChannels: 1, nSamplesPerSec: 48000, nAvgBytesPerSec: 192000, nBlockAlign: 4, wBitsPerSample: 32, cbSize: 0 };
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 5_000_000, 0, &format, None)?;
        let capture: IAudioCaptureClient = client.GetService()?;
        client.Start()?;
        let clip = clip();
        PlaySoundW(PCWSTR(clip.as_ptr().cast()), None, SND_MEMORY | SND_ASYNC | SND_NODEFAULT).ok()?;
        let (begin, length) = (now_ms(), clip.len() as f64 / 96.0);
        let (mut onsets, mut loud) = (Vec::<f64>::new(), -1e9f64);
        while now_ms() - begin < length + 500.0 {
            std::thread::sleep(Duration::from_millis(5));
            while capture.GetNextPacketSize()? > 0 {
                let (mut data, mut n, mut flags, mut at) = (std::ptr::null_mut(), 0, 0, 0u64);
                capture.GetBuffer(&mut data, &mut n, &mut flags, None, Some(&mut at))?;
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 == 0 {
                    for (i, v) in std::slice::from_raw_parts(data as *const f32, n as usize).iter().enumerate() {
                        let t = at as f64 / 10000.0 + i as f64 / 48.0;
                        if v.abs() > 0.05 { if t - loud > 150.0 { onsets.push(t) } loud = t; }
                    }
                }
                capture.ReleaseBuffer(n)?;
            }
        }
        let seen = seen.lock().unwrap();
        let mut first = Vec::new();
        let mut full = Vec::new();
        for o in &onsets {
            let before = seen.iter().take_while(|s| s.0 < *o).last().map_or(0, |s| s.1);
            let after = || seen.iter().filter(|s| s.0 >= *o && s.0 < o + 400.0);
            if let Some(s) = after().find(|s| s.1 > before.saturating_add(15)) { first.push(s.0 - o) }
            if let Some(s) = after().find(|s| s.1 >= 120) { full.push(s.0 - o) }
        }
        first.sort_by(f64::total_cmp); full.sort_by(f64::total_cmp);
        let q = |v: &Vec<f64>, p: f64| v.get(((v.len() as f64 * p) as usize).min(v.len().saturating_sub(1))).map_or(-1.0, |x| (x * 10.0).round() / 10.0);
        println!("{{\"hits\":{},\"followed\":{},\"firstMoveMs\":{{\"median\":{},\"p95\":{}}},\"brightMs\":{{\"n\":{},\"median\":{},\"p95\":{}}},\"updatesPerSecond\":{:.1}}}",
            onsets.len(), first.len(), q(&first, 0.5), q(&first, 0.95), full.len(), q(&full, 0.5), q(&full, 0.95), seen.len() as f64 / (length / 1000.0));
        Ok(())
    }
}
