# Test only. Serves impact80.html on localhost with a stand-in for the browser's USB access,
# so the page can be driven against the real keyboard without the browser's device prompt.
param([int]$Port = 8377)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Threading.Tasks; using Microsoft.Win32.SafeHandles;
public class Bridge {
 [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern SafeFileHandle CreateFile(string n,uint a,uint s,IntPtr p,uint c,uint f,IntPtr t);
 FileStream fs; Task<int> pending; byte[] buf;
 public Bridge(string path){ var h=CreateFile(path,0xC0000000,3,IntPtr.Zero,3,0x40000000,IntPtr.Zero);
  if(h.IsInvalid) throw new Exception("open failed "+Marshal.GetLastWin32Error()); fs=new FileStream(h,FileAccess.ReadWrite,0,true); }
 public byte[] Send(byte[] cmd){
  var o=new byte[33]; Array.Copy(cmd,0,o,1,32);
  if(pending==null){ buf=new byte[33]; pending=fs.ReadAsync(buf,0,33); }
  if(!fs.WriteAsync(o,0,33).Wait(1000)) throw new Exception("write timeout");
  while(pending.Wait(1000)){ var r=buf; buf=new byte[33]; pending=fs.ReadAsync(buf,0,33);
   if(r[1]==0xFF||r[1]==cmd[0]){ var x=new byte[32]; Array.Copy(r,1,x,0,32); return x; } }
  throw new Exception("no reply"); }
}
'@
$shim = @'
<script>
{ const L = [], log = window.hidLog = [];
  const d = { vendorId: 0x36B0, productId: 0x309F, opened: false, collections: [{ usagePage: 0xFF60, usage: 0x61 }],
    async open() { this.opened = true; }, addEventListener(_, f) { L.push(f); }, removeEventListener(_, f) { L.splice(L.indexOf(f), 1); },
    async sendReport(_, b) { log.push([...b.slice(0, 8)]); const r = await fetch('/hid', { method: 'POST', body: b }); if (!r.ok) throw new Error(await r.text());
      const data = new DataView(await r.arrayBuffer()); [...L].forEach(f => f({ data })); } };
  Object.defineProperty(navigator, 'hid', { value: { addEventListener() {}, getDevices: async () => [], requestDevice: async () => [d] } }); }
</script>
'@
$id = (Get-PnpDevice -PresentOnly | Where-Object InstanceId -match '^HID\\VID_36B0&PID_309F&MI_01').InstanceId
$kb = [Bridge]::new('\\?\' + ($id -replace '\\', '#') + '#{4d1e55b2-f16f-11cf-88cb-001111000030}')
$http = [Net.HttpListener]::new(); $http.Prefixes.Add("http://localhost:$Port/"); $http.Start(); "READY http://localhost:$Port/"
while ($true) {
  $c = $http.GetContext(); $res = $c.Response
  try {
    if ($c.Request.HttpMethod -eq 'POST') {
      if ($c.Request.Headers['Origin'] -ne "http://localhost:$Port") { throw 'wrong origin' }
      $ms = [IO.MemoryStream]::new(); $c.Request.InputStream.CopyTo($ms); $cmd = $ms.ToArray()
      # Only the commands the page uses: version, set key, set/get/save lighting, read keymap.
      if ($cmd.Length -ne 32 -or $cmd[0] -notin 1, 5, 7, 8, 9, 0x12) { throw 'command not allowed' }
      $out = $kb.Send($cmd)
    }
    else {
      $res.ContentType = 'text/html; charset=utf-8'
      $out = [Text.Encoding]::UTF8.GetBytes((Get-Content "$PSScriptRoot\impact80.html" -Raw).Replace('<head>', "<head>$shim"))
    }
  }
  catch { $res.StatusCode = 500; $out = [Text.Encoding]::UTF8.GetBytes("$_") }
  if ($c.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($out, 0, $out.Length) }
  $res.Close()
}
