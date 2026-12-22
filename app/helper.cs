// Prints a line whenever the foreground app or the default microphone's mute state changes:
//   app<TAB>chrome      mic<TAB>1
// Reads only the program name, never window titles or contents. Exits when its parent closes stdin.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

static class Helper
{
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr n);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr n);
        [PreserveSig] int GetChannelCount(out uint c);
        [PreserveSig] int SetMasterVolumeLevel(float f, IntPtr g);
        [PreserveSig] int SetMasterVolumeLevelScalar(float f, IntPtr g);
        [PreserveSig] int GetMasterVolumeLevel(out float f);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float f);
        [PreserveSig] int SetChannelVolumeLevel(uint c, float f, IntPtr g);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint c, float f, IntPtr g);
        [PreserveSig] int GetChannelVolumeLevel(uint c, out float f);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint c, out float f);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, IntPtr g);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m);
    }

    static string App()
    {
        uint pid;
        GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        if (pid == 0) return null;
        try { using (Process p = Process.GetProcessById((int)pid)) return p.ProcessName; }
        catch { return null; }
    }

    static string Mic()
    {
        object vol = null; IMMDevice dev = null;
        IMMDeviceEnumerator en = (IMMDeviceEnumerator)new DeviceEnumerator();
        try
        {
            if (en.GetDefaultAudioEndpoint(1, 2, out dev) != 0 || dev == null) return "none";
            Guid iid = typeof(IAudioEndpointVolume).GUID; bool muted;
            if (dev.Activate(ref iid, 23, IntPtr.Zero, out vol) != 0) return "none";
            return ((IAudioEndpointVolume)vol).GetMute(out muted) == 0 ? (muted ? "1" : "0") : "none";
        }
        catch { return "none"; }
        finally
        {
            if (vol != null) Marshal.ReleaseComObject(vol);
            if (dev != null) Marshal.ReleaseComObject(dev);
            Marshal.ReleaseComObject(en);
        }
    }

    [MTAThread]
    static void Main()
    {
        Thread t = new Thread(delegate() { while (Console.In.Read() >= 0) { } Environment.Exit(0); });
        t.IsBackground = true; t.Start();
        string app = null, mic = null;
        while (true)
        {
            string a = App(), m = Mic();
            if (a != null && a != app) { app = a; Console.Out.WriteLine("app\t" + a); }
            if (m != mic) { mic = m; Console.Out.WriteLine("mic\t" + m); }
            Console.Out.Flush();
            Thread.Sleep(500);
        }
    }
}
