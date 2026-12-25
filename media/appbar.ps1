# 在主螢幕頂端登記一條「應用程式工作列」（AppBar），讓最大化的視窗避開置頂工作列。
# 參數 -Height：高度（實體像素）。之後從 stdin 讀一行一個數字，可以改高度；stdin 關閉就取消登記並結束。
# 位置確定或改變時輸出一行 JSON（實體像素）：{"x":0,"y":0,"width":1920,"height":44}
param([int]$Height = 44)
$ErrorActionPreference = 'Stop'

# 注意：Windows PowerShell 5.1 的 Add-Type 只支援 C# 5 語法
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// 只用來登記的隱藏視窗，畫面由靈動島主程式自己畫
public class AppBarHost : NativeWindow {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct APPBARDATA { public int cbSize; public IntPtr hWnd; public uint uCallbackMessage; public uint uEdge; public RECT rc; public IntPtr lParam; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref APPBARDATA d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  const uint ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3, ABE_TOP = 1;
  const int ABN_POSCHANGED = 1;
  const int WM_DISPLAYCHANGE = 0x7E, WM_DPICHANGED = 0x2E0;
  const uint WM_SETH = 0x8001, WM_BYE = 0x8002;

  int height;
  RECT last;
  bool placed;
  readonly uint callback = RegisterWindowMessage("DynamicIslandAppBar");
  readonly uint taskbarCreated = RegisterWindowMessage("TaskbarCreated");
  readonly System.Windows.Forms.Timer redo = new System.Windows.Forms.Timer();

  APPBARDATA Data() {
    APPBARDATA d = new APPBARDATA();
    d.cbSize = Marshal.SizeOf(typeof(APPBARDATA)); d.hWnd = Handle; d.uCallbackMessage = callback; d.uEdge = ABE_TOP;
    return d;
  }

  void Register() { APPBARDATA d = Data(); SHAppBarMessage(ABM_NEW, ref d); Dock(true); }

  void Dock(bool force) {
    MONITORINFO mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromPoint(new POINT(), 1), ref mi)) return;
    APPBARDATA d = Data();
    d.rc = mi.rcMonitor; d.rc.B = d.rc.T + height;
    SHAppBarMessage(ABM_QUERYPOS, ref d); // 頂端如果已經有別的工作列，系統會把 T 往下移
    d.rc.B = d.rc.T + height;
    // 位置沒變就不要再送 SETPOS，否則會和其他工作列互相通知停不下來
    if (!force && placed && d.rc.L == last.L && d.rc.T == last.T && d.rc.R == last.R && d.rc.B == last.B) return;
    SHAppBarMessage(ABM_SETPOS, ref d);
    last = d.rc; placed = true;
    Console.Out.WriteLine("{\"x\":" + last.L + ",\"y\":" + last.T + ",\"width\":" + (last.R - last.L) + ",\"height\":" + (last.B - last.T) + "}");
    Console.Out.Flush();
  }

  void Later() { redo.Stop(); redo.Start(); }

  protected override void WndProc(ref Message m) {
    if (m.Msg == (int)callback) { if (m.WParam.ToInt64() == ABN_POSCHANGED) Dock(false); }
    else if (m.Msg == (int)taskbarCreated) Register(); // 檔案總管重新啟動後要重新登記
    else if (m.Msg == WM_DISPLAYCHANGE || m.Msg == WM_DPICHANGED) Later();
    else if (m.Msg == (int)WM_SETH) { height = m.WParam.ToInt32(); Dock(true); }
    else if (m.Msg == (int)WM_BYE) { APPBARDATA d = Data(); SHAppBarMessage(ABM_REMOVE, ref d); Application.ExitThread(); }
    base.WndProc(ref m);
  }

  public static void Run(int h) {
    // 用實體像素計算，不受顯示縮放影響（Windows 10 1607 以上才有這個函式）
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
    AppBarHost host = new AppBarHost();
    host.height = h;
    CreateParams cp = new CreateParams();
    cp.Caption = "DynamicIslandAppBar"; cp.Style = unchecked((int)0x80000000); cp.ExStyle = 0x08000080; // WS_POPUP、不取得焦點、不出現在 Alt+Tab
    host.CreateHandle(cp);
    host.redo.Interval = 800;
    host.redo.Tick += delegate { host.redo.Stop(); host.Dock(true); };
    host.Register();
    IntPtr hwnd = host.Handle;
    Thread t = new Thread(delegate() {
      StreamReader r = new StreamReader(Console.OpenStandardInput());
      string line; int v;
      try { while ((line = r.ReadLine()) != null) if (int.TryParse(line.Trim(), out v) && v > 0) PostMessage(hwnd, WM_SETH, new IntPtr(v), IntPtr.Zero); }
      catch (IOException) { }
      PostMessage(hwnd, WM_BYE, IntPtr.Zero, IntPtr.Zero);
    });
    t.IsBackground = true; t.Start();
    Application.Run();
  }
}
"@

[AppBarHost]::Run($Height)
