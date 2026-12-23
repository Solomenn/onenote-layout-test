# 在 Windows 测试机上看真的微软便笺：装上 → 打开 → 写几行字 → 截图 → 用 UI Automation 量写字区离便笺窗口四边多远
# 结果放进 results/win-sticky/：每一步的截图、量出来的数（边距.txt）、装的过程（装.txt）
$ErrorActionPreference = 'Continue'
$out = Join-Path (Get-Location) 'results/win-sticky'
New-Item -ItemType Directory -Force -Path $out | Out-Null
Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes
function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
"系统：" + (Get-CimInstance Win32_OperatingSystem).Caption | Out-File "$out/装.txt"
"屏幕：" + [System.Windows.Forms.Screen]::PrimaryScreen.Bounds | Out-File -Append "$out/装.txt"
# 1. 装：先看有没有，没有就用 winget 从微软商店装（Microsoft Sticky Notes 的商店编号 9NBLGGH4QGHW）
$pkg = Get-AppxPackage -Name Microsoft.MicrosoftStickyNotes
if (-not $pkg) {
  winget install --id 9NBLGGH4QGHW --source msstore --accept-package-agreements --accept-source-agreements --silent 2>&1 | Out-File -Append "$out/装.txt"
  $pkg = Get-AppxPackage -Name Microsoft.MicrosoftStickyNotes
}
"装上了没有：" + [bool]$pkg + "  版本：" + $pkg.Version | Out-File -Append "$out/装.txt"
if (-not $pkg) { Shot '0-没装上'; exit 0 }
# 2. 打开
Start-Process "shell:AppsFolder\Microsoft.MicrosoftStickyNotes_8wekyb3d8bbwe!App"
Start-Sleep 25
Shot '1-打开'
# 3. 找便笺窗口：名字里带 Sticky 或 便笺 的顶层窗口
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$lines = @()
foreach ($w in $wins) { $lines += ("顶层窗口：" + $w.Current.Name + "  " + $w.Current.ClassName + "  " + $w.Current.BoundingRectangle) }
$lines | Out-File "$out/窗口.txt"
# 4. 新建一张便笺、写几行字（Ctrl+N 新建，再打字）
$wsh = New-Object -ComObject WScript.Shell
$wsh.SendKeys('^n'); Start-Sleep 4
$wsh.SendKeys('ACM{ENTER}a,b=map(int,input().split()){ENTER}while True:{ENTER}    line=input()'); Start-Sleep 3
Shot '2-写了字'
# 5. 量：每个带 Sticky 的顶层窗口里，找可以写字的区域（Edit / Document），记下它和窗口的位置
$res = @()
foreach ($w in $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($w.Current.Name -notmatch 'Sticky|便笺|Note') { continue }
  $wr = $w.Current.BoundingRectangle
  $res += "窗口：$($w.Current.Name)  $wr"
  $all = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($e in $all) {
    $t = $e.Current.ControlType.ProgrammaticName
    $r = $e.Current.BoundingRectangle
    if ($r.Width -le 0) { continue }
    $res += ("  {0}  名字={1}  类={2}  位置={3}  离窗口左={4} 右={5} 上={6}" -f $t, $e.Current.Name, $e.Current.ClassName, $r, ($r.Left - $wr.Left), ($wr.Right - $r.Right), ($r.Top - $wr.Top))
  }
}
$res | Out-File "$out/边距.txt"
Shot '3-最后'
