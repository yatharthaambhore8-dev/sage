# Sage's Windows helper. Reads one JSON request per line and answers with one JSON line.
# It only knows the operations listed below. It never runs text it receives as a command.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class SageWindow { public long id; public string title; public string app; public bool minimized; public bool focused; }

public static class SageWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool LockWorkStation();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);

  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }

  public static void Init() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { } }

  public static string AppOf(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
  }
  public static string TitleOf(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }

  public static List<SageWindow> List() {
    var found = new List<SageWindow>(); IntPtr front = GetForegroundWindow();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;
      int cloaked; DwmGetWindowAttribute(h, 14, out cloaked, 4); if (cloaked != 0) return true;
      string t = TitleOf(h); if (t.Length == 0 || t == "Program Manager") return true;
      found.Add(new SageWindow { id = h.ToInt64(), title = t, app = AppOf(h), minimized = IsIconic(h), focused = h == front });
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static void Key(ushort vk, bool up) {
    var i = new INPUT { type = 1 }; i.u.ki.vk = vk; i.u.ki.flags = (uint)((up ? 2 : 0) | (Extended(vk) ? 1 : 0)); Send(i);
  }
  static bool Extended(ushort vk) { return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || (vk >= 0xAD && vk <= 0xB3); }
  static void Send(params INPUT[] i) {
    if (SendInput((uint)i.Length, i, Marshal.SizeOf(typeof(INPUT))) != i.Length)
      throw new Exception("Windows blocked the input. The window may be running as administrator.");
  }

  public static bool Focus(long id) {
    var h = new IntPtr(id); if (!IsWindow(h)) return false;
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int n = 0; n < 5 && GetForegroundWindow() != h; n++) {
      // Windows only lets a background program switch windows right after a key press.
      Key(0x12, false); SetForegroundWindow(h); Key(0x12, true); Thread.Sleep(80);
    }
    return GetForegroundWindow() == h;
  }
  public static bool Minimize(long id) { var h = new IntPtr(id); if (!IsWindow(h)) return false; ShowWindow(h, 6); Thread.Sleep(200); return IsIconic(h); }
  public static bool Close(long id, int waitMs) {
    var h = new IntPtr(id); if (!IsWindow(h)) return false;
    PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero);
    for (int t = 0; t < waitMs; t += 100) { if (!IsWindow(h) || !IsWindowVisible(h)) return true; Thread.Sleep(100); }
    return false;
  }
  public static void Press(int[] keys) {
    foreach (int k in keys) Key((ushort)k, false);
    Thread.Sleep(30);
    for (int n = keys.Length - 1; n >= 0; n--) Key((ushort)keys[n], true);
  }
  public static bool Type(long id, string text) {
    foreach (char c in text) {
      // Stop at once if another window comes to the front.
      if (GetForegroundWindow() != new IntPtr(id)) return false;
      if (c == '\r') continue;
      if (c == '\n') { Press(new[] { 0x0D }); continue; }
      var d = new INPUT { type = 1 }; d.u.ki.scan = c; d.u.ki.flags = 4;
      var u = d; u.u.ki.flags = 6; Send(d, u); Thread.Sleep(4);
    }
    return true;
  }
  static INPUT Mouse(uint flags, int data) { var i = new INPUT { type = 0 }; i.u.mi.flags = flags; i.u.mi.data = unchecked((uint)data); return i; }
  public static void Click(int x, int y, string button, int times) {
    SetCursorPos(x, y); Thread.Sleep(60);
    uint down = button == "right" ? 8u : 2u, up = button == "right" ? 16u : 4u;
    for (int n = 0; n < times; n++) { Send(Mouse(down, 0), Mouse(up, 0)); Thread.Sleep(60); }
  }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static void Scroll(long id, int amount) {
    // The wheel acts on the window under the pointer, so move the pointer there first.
    RECT r; if (GetWindowRect(new IntPtr(id), out r)) { SetCursorPos((r.l + r.r) / 2, (r.t + r.b) / 2); Thread.Sleep(60); }
    Send(Mouse(0x800, amount * 120));
  }
  public static void Lock() { if (!LockWorkStation()) throw new Exception("Windows did not lock the PC."); }
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int a(); int b(); int c(); int d();
  int SetMasterVolumeLevelScalar(float level, ref Guid ctx); int e();
  int GetMasterVolumeLevelScalar(out float level); int f(); int g(); int h(); int i();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int a(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }

public static class SageAudio {
  static IAudioEndpointVolume Get() {
    IMMDevice dev; object o; var iid = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(((IMMDeviceEnumerator)new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out dev));
    Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out o));
    return (IAudioEndpointVolume)o;
  }
  public static int Volume { get { float v; Get().GetMasterVolumeLevelScalar(out v); return (int)Math.Round(v * 100); }
    set { var g = Guid.Empty; Marshal.ThrowExceptionForHR(Get().SetMasterVolumeLevelScalar(value / 100f, ref g)); } }
  public static bool Muted { get { bool m; Get().GetMute(out m); return m; }
    set { var g = Guid.Empty; Marshal.ThrowExceptionForHR(Get().SetMute(value, ref g)); } }
}
'@
[SageWin]::Init()

function Get-FocusInfo {
  # Looks at the text box that would receive typing, so passwords are never typed.
  $h = [SageWin]::GetForegroundWindow()
  $isPassword = $false
  try {
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($el) { $isPassword = [bool]$el.Current.IsPassword }
  } catch { }
  @{ id = $h.ToInt64(); title = [SageWin]::TitleOf($h); app = [SageWin]::AppOf($h); isPassword = $isPassword }
}

function Invoke-Operation($op, $a) {
  switch ($op) {
    'ping'       { 'ready' }
    'windows'    { ,@([SageWin]::List()) }
    'focus'      { [SageWin]::Focus([long]$a.id) }
    'minimize'   { [SageWin]::Minimize([long]$a.id) }
    'close'      { [SageWin]::Close([long]$a.id, 4000) }
    'focused'    { Get-FocusInfo }
    'type'       { [SageWin]::Type([long]$a.id, [string]$a.text) }
    'press'      { [SageWin]::Press([int[]]$a.keys); $true }
    'click'      { [SageWin]::Click([int]$a.x, [int]$a.y, [string]$a.button, [int]$a.times); $true }
    'scroll'     { [SageWin]::Scroll([long]$a.id, [int]$a.amount); $true }
    'power'      {
      $mode = if ($a.restart) { '/r' } else { '/s' }
      & "$env:SystemRoot\System32\shutdown.exe" $mode /t 10 | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Windows did not accept the request.' }
      $true
    }
    'cancel-power' { $ErrorActionPreference = 'SilentlyContinue'; & "$env:SystemRoot\System32\shutdown.exe" /a 2>&1 | Out-Null; $true }
    'lock'       { [SageWin]::Lock(); $true }
    'volume'     { @{ volume = [SageAudio]::Volume; muted = [SageAudio]::Muted } }
    'set-volume' { [SageAudio]::Volume = [int]$a.level; @{ volume = [SageAudio]::Volume; muted = [SageAudio]::Muted } }
    'set-mute'   { [SageAudio]::Muted = [bool]$a.muted; @{ volume = [SageAudio]::Volume; muted = [SageAudio]::Muted } }
    'brightness' { [int](Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness }
    'set-brightness' {
      $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
      if (-not $m) { throw 'This screen does not support brightness control.' }
      Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$a.level } | Out-Null
      Start-Sleep -Milliseconds 300
      [int](Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness
    }
    'apps'       { ,@(Get-StartApps | ForEach-Object { @{ name = $_.Name; id = $_.AppID } }) }
    'launch'     {
      # Only apps from the Start menu list, never a free path or arguments.
      $app = Get-StartApps | Where-Object { $_.AppID -ceq [string]$a.id } | Select-Object -First 1
      if (-not $app) { throw "That app is not installed" }
      Start-Process -FilePath "shell:AppsFolder\$($app.AppID)"
      $true
    }
    'battery'    {
      $b = Get-CimInstance Win32_Battery | Select-Object -First 1
      if ($b) { @{ percent = [int]$b.EstimatedChargeRemaining; charging = ($b.BatteryStatus -ne 1) } } else { $null }
    }
    'system'     {
      $g = @(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name })
      $d = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { @{ drive = $_.DeviceID; freeGB = [math]::Round($_.FreeSpace / 1GB, 1); sizeGB = [math]::Round($_.Size / 1GB, 1) } })
      @{ windows = (Get-CimInstance Win32_OperatingSystem).Caption; graphics = $g; disks = $d }
    }
    default      { throw "Unknown operation" }
  }
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line) { continue }
  $r = $line | ConvertFrom-Json
  try { $out = @{ id = $r.id; ok = $true; value = (Invoke-Operation $r.op $r.args) } }
  catch { $out = @{ id = $r.id; ok = $false; error = $_.Exception.GetBaseException().Message } }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 6))
}
