Add-Type -AssemblyName System.Windows.Forms
$f=[Windows.Forms.Form]@{WindowState='Maximized';FormBorderStyle='None';TopMost=$true;BackColor='Red';ShowInTaskbar=$false}
$t=[Windows.Forms.Timer]@{Interval=2200}; $script:n=0
$t.Add_Tick({ $script:n++; if($script:n -eq 1){$f.BackColor='Blue'}else{$f.Close()} }); $f.Add_Shown({$f.Activate();$t.Start()}); [Windows.Forms.Application]::Run($f)
