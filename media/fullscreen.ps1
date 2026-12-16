# 偵測主螢幕上是否有全螢幕程式（遊戲、全螢幕影片、簡報），狀態改變時輸出一行 JSON：{"fullscreen":true/false,"exe":"..."}
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FS {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
  public static uint LastPid;
  // 0 = 沒有, 1 = 全螢幕
  public static int Check() {
    LastPid = 0;
    int q;
    // 3 = D3D 獨佔全螢幕（遊戲），4 = 簡報模式
    if (SHQueryUserNotificationState(out q) == 0 && (q == 3 || q == 4)) {
      IntPtr f = GetForegroundWindow(); uint p; GetWindowThreadProcessId(f, out p); LastPid = p;
      return 1;
    }
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return 0;
    var sb = new StringBuilder(256); GetClassName(h, sb, 256);
    string cls = sb.ToString();
    if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd") return 0; // 桌面、工作列
    RECT r; if (!GetWindowRect(h, out r)) return 0;
    var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref mi)) return 0;
    if ((mi.dwFlags & 1) == 0) return 0; // 不是主螢幕（靈動島在主螢幕）
    const int WS_CAPTION = 0x00C00000;
    if ((GetWindowLong(h, -16) & WS_CAPTION) == WS_CAPTION) return 0; // 有標題列 = 一般最大化視窗
    var m = mi.rcMonitor;
    if (r.L <= m.L && r.T <= m.T && r.R >= m.R && r.B >= m.B) {
      uint pid; GetWindowThreadProcessId(h, out pid); LastPid = pid;
      return 1;
    }
    return 0;
  }
}
"@

# 獨立的型別：就算這段編譯失敗，上面的全螢幕偵測也照常運作
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FSU {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO { public int cbSize; public uint flags; public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret; public RECT rcCaret; }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint tid, ref GUITHREADINFO info);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
  // 左鍵是否按著（用來偵測「點了靈動島，但點擊沒送到靈動島」）
  public static bool LeftDown() { return (GetAsyncKeyState(1) & 0x8000) != 0; }
  public static string Cursor() { POINT p; GetCursorPos(out p); return p.X + "," + p.Y; }
  // 游標底下最上層的視窗，以及目前抓住滑鼠（capture）的視窗：用來找出是誰擋住了靈動島的點擊
  public static string Under() {
    POINT p; if (!GetCursorPos(out p)) return "";
    IntPtr h = GetAncestor(WindowFromPoint(p), 2);
    var sb = new StringBuilder(256); GetClassName(h, sb, 256);
    uint pid; GetWindowThreadProcessId(h, out pid);
    var gi = new GUITHREADINFO(); gi.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    uint cpid = 0;
    if (GetGUIThreadInfo(0, ref gi) && gi.hwndCapture != IntPtr.Zero) GetWindowThreadProcessId(gi.hwndCapture, out cpid);
    return pid + "|" + sb.ToString() + "|" + cpid;
  }
}
"@

# 主程式結束（stdin 關閉）時跟著結束
$stdinStream = [Console]::OpenStandardInput()
$inBuf = New-Object byte[] 64
$readTask = $stdinStream.ReadAsync($inBuf, 0, 64)
$last = $null
$lastUnder = $null
$names = @{}
function NameOf($id) {
    if (-not $id -or $id -eq '0') { return '' }
    if (-not $names.ContainsKey($id)) { $names[$id] = (Get-Process -Id ([int]$id)).ProcessName }
    return $names[$id]
}
$tick = 0
$wasDown = $false
while ($true) {
    # 每 50ms：回報游標底下的視窗（有變化才輸出）、偵測左鍵按下
    $u = [FSU]::Under()
    $parts = $u.Split('|')
    if ($u -ne $lastUnder) {
        $lastUnder = $u
        if ($parts.Length -eq 3) {
            [Console]::Out.WriteLine((@{ under = [int]$parts[0]; underName = (NameOf $parts[0]); underClass = $parts[1]; capture = [int]$parts[2]; captureName = (NameOf $parts[2]) } | ConvertTo-Json -Compress))
        }
    }
    $down = [FSU]::LeftDown()
    if ($down -and -not $wasDown -and $parts.Length -eq 3) {
        $xy = ([FSU]::Cursor()).Split(',')
        [Console]::Out.WriteLine((@{ click = $true; x = [int]$xy[0]; y = [int]$xy[1]; under = [int]$parts[0]; underName = (NameOf $parts[0]); underClass = $parts[1] } | ConvertTo-Json -Compress))
    }
    $wasDown = $down
    $tick++
    if ($tick % 20 -ne 0) { Start-Sleep -Milliseconds 50; continue }

    if ($readTask.IsCompleted) {
        if ($readTask.IsFaulted -or $readTask.Result -le 0) { exit 0 }
        $readTask = $stdinStream.ReadAsync($inBuf, 0, 64)
    }
    $fs = [FS]::Check()
    $pidNow = [FS]::LastPid
    # 前景是靈動島自己（或它的設定視窗）時不算
    if ($fs -eq 1 -and $pidNow -ne 0) {
        $p = Get-Process -Id $pidNow
        if ($p -and $p.ProcessName -match '^DynamicIsland$|^electron$') { $fs = 0 }
    }
    $state = "$fs"
    if ($state -ne $last) {
        $last = $state
        $exe = ''
        if ($fs -eq 1 -and $pidNow) { $exe = (Get-Process -Id $pidNow).ProcessName }
        [Console]::Out.WriteLine((@{ fullscreen = ($fs -eq 1); exe = "$exe" } | ConvertTo-Json -Compress))
    }
    Start-Sleep -Milliseconds 50
}
