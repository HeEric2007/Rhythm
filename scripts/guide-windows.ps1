# Opens the installer the way a player does and photographs every step. For the guide-pictures workflow.
New-Item -ItemType Directory -Force shots | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Shot($name) {
  $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  [System.Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
  $image.Save("$PWD\shots\$name.png")
}
# The build machines have SmartScreen switched off; this is the setting Windows comes with.
Set-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer SmartScreenEnabled Warn
New-Item -Force HKLM:\SOFTWARE\Policies\Microsoft\Windows\System | Out-Null
Set-ItemProperty HKLM:\SOFTWARE\Policies\Microsoft\Windows\System EnableSmartScreen 1 -Type DWord
$exe = Resolve-Path release\Rhythm-Windows.exe
# What a browser adds to a download.
Set-Content -Path $exe -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3"
Shot 0-desktop
Start-Process explorer.exe $exe
Start-Sleep 20
Shot 1-more
[System.Windows.Forms.SendKeys]::SendWait('{TAB}{ENTER}')
Start-Sleep 3
Shot 2-run
Get-Process | Where-Object MainWindowTitle | Format-Table Name, MainWindowTitle
exit 0
