# Listens for the Browser Home key (the "home page" key on many keyboards and remotes, and
# one a FLIRC receiver can send) anywhere in Windows, and prints "home" each time it is
# pressed. main.mjs reads that and brings StreamTV back. Electron's own shortcuts can't
# use this key, so this small helper registers it instead.
param([int]$ParentPid = 0)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class StreamTvHomeKey {
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }

  [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hWnd, uint min, uint max);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);

  const uint MOD_NOREPEAT = 0x4000;
  const uint VK_BROWSER_HOME = 0xAC;
  const uint WM_HOTKEY = 0x0312;

  public static void Run(int parentPid) {
    // Quit when StreamTV does, so the key isn't left taken.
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
    if (!RegisterHotKey(IntPtr.Zero, 1, MOD_NOREPEAT, VK_BROWSER_HOME)) {
      Console.WriteLine("failed " + Marshal.GetLastWin32Error());
      return;
    }
    Console.WriteLine("ready");
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
      if (msg.message == WM_HOTKEY) {
        // This helper got the key press, so Windows lets it hand the screen to StreamTV.
        AllowSetForegroundWindow(-1);
        Console.WriteLine("home");
      }
    }
  }
}
'@

[StreamTvHomeKey]::Run($ParentPid)
