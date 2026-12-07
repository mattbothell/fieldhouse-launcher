# StreamTV's Windows helper, started by main.mjs. Electron can't do these things itself:
#
#   - Listens anywhere in Windows for two media keys a FLIRC receiver can send:
#       Browser Home    -> prints "home"
#       Browser Search  -> prints "keyboard <window> <title>": the remote keyboard, for
#                          typing into the app on screen (<title> is base64 UTF-8)
#   - Takes commands, one per line, on standard input:
#       keyboard              print "keyboard <window> <title>" for the app on screen now
#                             (for the Ctrl+Shift+K shortcut, which Electron receives)
#       type <window> <text>  bring that window back and type the text (base64 UTF-8)
#                             into whatever box has the cursor
#       front <window>        just bring that window back
param([int]$ParentPid = 0)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class StreamTvInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public InputUnion u; }

  [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hWnd, uint min, uint max);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);

  const uint MOD_NOREPEAT = 0x4000;
  const uint VK_BROWSER_SEARCH = 0xAA;
  const uint VK_BROWSER_HOME = 0xAC;
  const uint WM_HOTKEY = 0x0312;
  const uint INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_KEYUP = 0x2;
  const uint KEYEVENTF_UNICODE = 0x4;
  static readonly object outLock = new object();

  static void Say(string line) { lock (outLock) { Console.WriteLine(line); } }

  /** "keyboard <window> <title>" for the window on screen now, and what it's called. */
  static void ReportForeground() {
    IntPtr w = GetForegroundWindow();
    StringBuilder sb = new StringBuilder(512);
    GetWindowText(w, sb, sb.Capacity);
    string title = sb.ToString();
    if (title.Length == 0) {
      try {
        uint pid; GetWindowThreadProcessId(w, out pid);
        Process p = Process.GetProcessById((int)pid);
        title = p.MainModule.FileVersionInfo.FileDescription ?? p.ProcessName;
      } catch { title = ""; }
    }
    Say("keyboard " + w.ToInt64() + " " + Convert.ToBase64String(Encoding.UTF8.GetBytes(title)));
  }

  /** Brings a window back to the front, even though this helper isn't the front app. */
  static bool Front(IntPtr w) {
    if (!IsWindow(w)) return false;
    if (GetForegroundWindow() == w) return true;
    uint pid;
    uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint me = GetCurrentThreadId();
    // Windows lets a thread that shares input with the front app change the front app.
    bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
    try { BringWindowToTop(w); SetForegroundWindow(w); }
    finally { if (attached) AttachThreadInput(me, fgThread, false); }
    for (int i = 0; i < 20 && GetForegroundWindow() != w; i++) Thread.Sleep(25);
    return GetForegroundWindow() == w;
  }

  /** Types text as if on a keyboard, character by character (any language or symbol). */
  static void Type(string text) {
    int size = Marshal.SizeOf(typeof(INPUT));
    foreach (char c in text) {
      INPUT[] pair = new INPUT[2];
      pair[0].type = INPUT_KEYBOARD;
      pair[0].u.ki.wScan = c;
      pair[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
      pair[1].type = INPUT_KEYBOARD;
      pair[1].u.ki.wScan = c;
      pair[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
      SendInput(2, pair, size);
      Thread.Sleep(8); // some apps drop keys that arrive all at once
    }
  }

  static void Commands() {
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      try {
        string[] parts = line.Trim().Split(' ');
        if (parts[0] == "keyboard") {
          ReportForeground();
        } else if (parts[0] == "front" && parts.Length >= 2) {
          Front(new IntPtr(long.Parse(parts[1])));
        } else if (parts[0] == "type" && parts.Length >= 3) {
          IntPtr w = new IntPtr(long.Parse(parts[1]));
          string text = Encoding.UTF8.GetString(Convert.FromBase64String(parts[2]));
          if (Front(w)) {
            Thread.Sleep(150); // let the app put its cursor back in the box
            Type(text);
            Say("typed");
          } else {
            Say("type-failed");
          }
        }
      } catch (Exception e) {
        Say("error " + e.Message.Replace('\n', ' '));
      }
    }
    Environment.Exit(0); // StreamTV closed our input
  }

  public static void Run(int parentPid) {
    // Quit when StreamTV does, so the keys aren't left taken.
    if (parentPid > 0) {
      Thread watch = new Thread(delegate () {
        while (true) {
          try { if (Process.GetProcessById(parentPid).HasExited) break; } catch { break; }
          Thread.Sleep(2000);
        }
        Environment.Exit(0);
      });
      watch.IsBackground = true;
      watch.Start();
    }
    Thread commands = new Thread(Commands);
    commands.IsBackground = true;
    commands.Start();

    bool home = RegisterHotKey(IntPtr.Zero, 1, MOD_NOREPEAT, VK_BROWSER_HOME);
    bool search = RegisterHotKey(IntPtr.Zero, 2, MOD_NOREPEAT, VK_BROWSER_SEARCH);
    Say("ready home=" + home + " keyboard=" + search);
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
      if (msg.message != WM_HOTKEY) continue;
      // This helper got the key press, so Windows lets it hand the screen to StreamTV.
      AllowSetForegroundWindow(-1);
      if (msg.wParam.ToInt32() == 1) Say("home");
      else ReportForeground();
    }
  }
}
'@

[StreamTvInput]::Run($ParentPid)
