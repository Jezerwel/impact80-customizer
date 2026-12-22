param($Title,[string]$Keys,[int]$Message=0,[int]$W=0)
Add-Type -Namespace N -Name U -MemberDefinition '[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern IntPtr FindWindowW(string c,string t);[DllImport("user32.dll")]public static extern bool PostMessageW(IntPtr h,uint m,IntPtr w,IntPtr l);[DllImport("user32.dll")]public static extern IntPtr SendMessageW(IntPtr h,uint m,IntPtr w,IntPtr l);'
$h=[N.U]::FindWindowW('Impact80Customizer',$Title); if($h -eq 0){'no window'; exit 1}
if($Message){ [void][N.U]::SendMessageW($h,$Message,$W,0); 'sent'; exit }
[void][N.U]::PostMessageW($h,0x8001,0,0x205); Start-Sleep -Milliseconds 500
foreach($k in $Keys.Split(',')){ [void][N.U]::PostMessageW($h,0x100,[int]$k,0); Start-Sleep -Milliseconds 80 }
'menu used'
