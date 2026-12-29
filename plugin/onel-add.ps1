# 资源管理器右键「添加到 Obsidian」用的小脚本
# 右键菜单调用：powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File onel-add.ps1 "%1"
# 作用：把选中的文件路径编码后交给 Obsidian（obsidian://onel-add?file=…），
#       插件收到后把文件复制成 资源库"临时" → 笔记本"临时" → 分区"临时" → 小节"临时" 里的一页
# 例：右键 D:\下载\a b.pdf → D:\下载\a b.pdf 编码成 D%3A%5C%E4%B8%8B%E8%BD%BD%5Ca%20b.pdf → 打开 obsidian://onel-add?file=…

param([Parameter(Mandatory = $true)][string]$Path)

$p = $Path
try { $p = [System.IO.Path]::GetFullPath($Path) } catch { }

$enc = [System.Uri]::EscapeDataString($p)
$url = "obsidian://onel-add?file=$enc"

function Invoke-Onel($u) {
  try { Start-Process -FilePath $u; return $true } catch { return $false }
}

if (-not (Invoke-Onel $url)) {
  # 极少数情况下 obsidian:// 还没注册到系统：先拉起 Obsidian，等它装好协议再交一次
  $exe = Join-Path $env:LOCALAPPDATA 'Obsidian\Obsidian.exe'
  if (-not (Test-Path $exe)) { $exe = 'C:\Program Files\Obsidian\Obsidian.exe' }
  if (Test-Path $exe) {
    Start-Process -FilePath $exe
    Start-Sleep -Seconds 4
    [void](Invoke-Onel $url)
  }
}
