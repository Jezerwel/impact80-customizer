//! USB link to the keyboard: 32-byte VIA messages on the raw HID interface.
use windows::core::{w, PCWSTR};
use windows::Win32::Devices::DeviceAndDriverInstallation::*;
use windows::Win32::Devices::HumanInterfaceDevice::{HidD_FlushQueue, GUID_DEVINTERFACE_HID};
use windows::Win32::Foundation::*;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

pub type Reply = [u8; 32];

pub struct Keyboard {
    file: HANDLE,
    event: HANDLE,
}
// The handles are only used by the engine thread that owns the value.
unsafe impl Send for Keyboard {}

/// Keymap reset, memory reset, firmware mode and macro reset are never sent.
fn forbidden(command: u8) -> bool {
    matches!(command, 0x06 | 0x0A | 0x0B | 0x10)
}

fn device_path() -> Option<Vec<u16>> {
    unsafe {
        let mut len = 0;
        if CM_Get_Device_Interface_List_SizeW(&mut len, &GUID_DEVINTERFACE_HID, PCWSTR::null(), CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != CR_SUCCESS {
            return None;
        }
        let mut list = vec![0u16; len as usize];
        if CM_Get_Device_Interface_ListW(&GUID_DEVINTERFACE_HID, PCWSTR::null(), &mut list, CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != CR_SUCCESS {
            return None;
        }
        list.split(|c| *c == 0)
            .find(|p| String::from_utf16_lossy(p).to_lowercase().contains("vid_36b0&pid_309f&mi_01"))
            .map(|p| p.iter().copied().chain([0]).collect())
    }
}

impl Keyboard {
    pub fn open() -> Option<Self> {
        let path = device_path()?;
        unsafe {
            let access = (GENERIC_READ | GENERIC_WRITE).0;
            let file = CreateFileW(PCWSTR(path.as_ptr()), access, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, None).ok()?;
            let event = match CreateEventW(None, true, false, w!("")) {
                Ok(e) => e,
                Err(_) => {
                    let _ = CloseHandle(file);
                    return None;
                }
            };
            let _ = HidD_FlushQueue(file);
            Some(Self { file, event })
        }
    }

    /// Runs one read or write. Windows owns the buffer until it is done, so it lives on the heap and is
    /// given up for good in the rare case that Windows does not return it, such as a cable pulled mid-transfer.
    fn transfer(&self, data: [u8; 33], start: impl Fn(HANDLE, &mut [u8; 33], *mut OVERLAPPED) -> windows::core::Result<()>) -> Result<[u8; 33], String> {
        let gone = || "Keyboard not connected".to_string();
        unsafe {
            let mut job = Box::new((data, OVERLAPPED { hEvent: self.event, ..Default::default() }));
            let o: *mut OVERLAPPED = &mut job.1;
            if let Err(e) = start(self.file, &mut job.0, o) {
                if e.code() != ERROR_IO_PENDING.to_hresult() { return Err(gone()) }
            }
            let mut n = 0;
            if WaitForSingleObject(self.event, 1000) == WAIT_OBJECT_0 {
                return GetOverlappedResult(self.file, o, &mut n, false).map(|_| job.0).map_err(|_| gone());
            }
            let _ = CancelIoEx(self.file, Some(o));
            if WaitForSingleObject(self.event, 1000) != WAIT_OBJECT_0 {
                std::mem::forget(job);
                return Err(gone());
            }
            Err("The keyboard did not answer".into())
        }
    }

    /// Sends one command and returns the reply whose first `matching` bytes repeat it.
    pub fn send(&self, bytes: &[u8], matching: usize) -> Result<Reply, String> {
        if bytes.is_empty() || bytes.len() > 32 || matching > bytes.len() || forbidden(bytes[0]) {
            return Err("Command not allowed".into());
        }
        let mut out = [0u8; 33];
        out[1..=bytes.len()].copy_from_slice(bytes);
        self.transfer(out, |f, b, o| unsafe { WriteFile(f, Some(b), None, Some(o)) })?;
        // Another program, such as a VIA tab, can also cause replies, so skip the ones that are not ours.
        for _ in 0..40 {
            let buf = self.transfer([0; 33], |f, b, o| unsafe { ReadFile(f, Some(b), None, Some(o)) })?;
            if buf[1] == 0xFF {
                return Err("The keyboard rejected the command".into());
            }
            if buf[1..=matching] == bytes[..matching] {
                return Ok(buf[1..].try_into().unwrap());
            }
        }
        Err("The keyboard did not answer".into())
    }

    /// Reads a block of keyboard memory 28 bytes at a time.
    pub fn read_block(&self, command: u8, size: usize) -> Result<Vec<u8>, String> {
        let mut out = Vec::with_capacity(size);
        while out.len() < size {
            let (o, n) = (out.len(), (size - out.len()).min(28));
            let r = self.send(&[command, (o >> 8) as u8, o as u8, n as u8], 4)?;
            out.extend_from_slice(&r[4..4 + n]);
        }
        Ok(out)
    }
}

impl Drop for Keyboard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.file);
            let _ = CloseHandle(self.event);
        }
    }
}
