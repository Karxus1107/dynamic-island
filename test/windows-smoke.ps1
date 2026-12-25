# 在真的 Windows 桌面上啟動程式，檢查置頂工作列有沒有預留空間、關閉後有沒有歸還，並截圖（給 GitHub Actions 用）
param([string]$Out = 'smoke')
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw '這個腳本會覆寫 %APPDATA%\DynamicIsland 的設定，只給 GitHub Actions 用' }
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, uint b, ref RECT r, uint f);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public static int Top() { RECT r = new RECT(); SystemParametersInfo(0x30, 0, ref r, 0); return r.T; }
}
"@
$data = Join-Path $env:APPDATA 'DynamicIsland'
$electron = Resolve-Path 'node_modules/electron/dist/electron.exe'
$failed = @()
function Check($name, $ok, $detail) { Write-Host ("{0} {1}  {2}" -f $(if ($ok) { 'OK  ' } else { 'FAIL' }), $name, $detail); if (-not $ok) { $script:failed += $name } }
function Shot($name) {
    $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen(0, 0, 0, 0, $bmp.Size)
    $bmp.Save((Join-Path (Resolve-Path $Out) "$name.png")); $g.Dispose()
    return $bmp
}
function Hex($bmp, $x, $y) { $c = $bmp.GetPixel($x, $y); return '{0:x2}{1:x2}{2:x2}' -f $c.R, $c.G, $c.B }
# 暫時：把截圖印在記錄裡
function Dump($name) {
    $i = [System.Drawing.Image]::FromFile((Join-Path (Resolve-Path $Out) "$name.png")); $m = New-Object IO.MemoryStream
    $i.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg); $s = [Convert]::ToBase64String($m.ToArray())
    for ($k = 0; $k -lt $s.Length; $k += 4000) { Write-Host "@@$name@@$($s.Substring($k, [Math]::Min(4000, $s.Length - $k)))" }
}
function WaitTop($want, $sec) { for ($i = 0; $i -lt $sec * 2 -and [W]::Top() -ne $want; $i++) { Start-Sleep -Milliseconds 500 }; return [W]::Top() }
function Launch($style) {
    New-Item -ItemType Directory -Force $data | Out-Null
    [IO.File]::WriteAllText((Join-Path $data 'settings.json'), (@{ ui = @{ style = $style } } | ConvertTo-Json))
    return Start-Process $electron -ArgumentList '.' -PassThru
}

$before = [W]::Top()
$np = Start-Process notepad -WindowStyle Maximized -PassThru

$p = Launch 'bar'
$top = WaitTop ($before + 44) 40
Check '工作列預留 44px' ($top -eq $before + 44) "可用範圍頂端 $before -> $top"
Start-Sleep 5
$s = Shot 'bar'
Check '工作列有畫出來' ((Hex $s 4 22) -eq '0c0c0f') (Hex $s 4 22)
[W]::SetCursorPos(60, 22) | Out-Null; Start-Sleep -Milliseconds 500
[W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep 2
$s = Shot 'bar-panel'
Check '點天氣會拉出面板' ((Hex $s 150 56) -eq '151519') (Hex $s 150 56)
[W]::SetCursorPos(600, 500) | Out-Null; Start-Sleep 2
$s = Shot 'bar-closed'
Check '滑鼠離開後面板收起' ((Hex $s 150 56) -ne '151519') (Hex $s 150 56)
Stop-Process -Id $p.Id -Force   # 模擬程式當掉：空間也要還給桌面
$top = WaitTop $before 15
Check '結束後歸還空間' ($top -eq $before) "可用範圍頂端 $top"
Start-Sleep 3

$p = Launch 'island'
Start-Sleep 15
Check '靈動島不預留空間' ([W]::Top() -eq $before) "可用範圍頂端 $([W]::Top())"
Shot 'island' | Out-Null
Stop-Process -Id $p.Id -Force
$np | Stop-Process -Force -ErrorAction SilentlyContinue

$log = Join-Path $data 'main.log'
Get-Content $log -Encoding UTF8
Copy-Item $log $Out
Check '點擊沒有遺失、沒有錯誤' (-not (Select-String -Path $log -Pattern '點擊遺失|uncaughtException|render-process-gone|appbar:' -Encoding UTF8)) ''
'bar', 'bar-panel', 'bar-closed', 'island' | ForEach-Object { Dump $_ }
if ($failed) { Write-Host "失敗：$($failed -join '、')"; exit 1 }
