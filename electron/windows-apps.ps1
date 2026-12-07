# Lists the apps in the Start menu (desktop programs and Microsoft Store apps) as JSON,
# saving each one's icon as a 256-pixel PNG in -OutDir. Used by main.mjs.
# Each app opens with: explorer.exe shell:AppsFolder\<appId>
param([Parameter(Mandatory = $true)][string]$OutDir, [switch]$NoIcons)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# Anything that goes wrong is written to standard error, and the list still comes out.
function Warn($what, $err) { [Console]::Error.WriteLine($what + ': ' + ($err | Out-String).Trim()) }

# The shell draws any Start-menu item's icon at a large size, for Store apps too.
# (Written for the C# 5 compiler that Windows PowerShell uses.)
# -NoIcons: StreamTV is trying again after this script crashed reading icons.
$iconsOk = -not $NoIcons
if ($iconsOk) { try {
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class LauncherIcon {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory {
    [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm);
  }
  [StructLayout(LayoutKind.Sequential)]
  struct SIZE { public int cx; public int cy; }
  [StructLayout(LayoutKind.Sequential)]
  struct BITMAP { public int bmType; public int bmWidth; public int bmHeight; public int bmWidthBytes; public short bmPlanes; public short bmBitsPixel; public IntPtr bmBits; }
  [StructLayout(LayoutKind.Sequential)]
  struct BITMAPINFO {
    public int biSize; public int biWidth; public int biHeight; public short biPlanes; public short biBitCount;
    public int biCompression; public int biSizeImage; public int biXPelsPerMeter; public int biYPelsPerMeter;
    public int biClrUsed; public int biClrImportant;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)] public uint[] colors; // room Windows may write into
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory item);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int size, ref BITMAP bm);
  [DllImport("gdi32.dll")] static extern int GetDIBits(IntPtr hdc, IntPtr hbm, uint start, uint lines, [Out] byte[] bits, ref BITMAPINFO bi, uint usage);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);

  public static bool Save(string parsingName, string outPath, int size) {
    IShellItemImageFactory factory;
    SHCreateItemFromParsingName(parsingName, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out factory);
    SIZE s; s.cx = size; s.cy = size;
    IntPtr hbm;
    // SIIGBF_BIGGERSIZEOK | SIIGBF_ICONONLY
    if (factory.GetImage(s, 0x1 | 0x4, out hbm) != 0 || hbm == IntPtr.Zero) return false;
    try {
      BITMAP bm = new BITMAP();
      if (GetObject(hbm, Marshal.SizeOf(typeof(BITMAP)), ref bm) == 0) return false;
      int w = bm.bmWidth, h = Math.Abs(bm.bmHeight);
      if (w <= 0 || h <= 0 || w > 1024 || h > 1024) return false;

      // Windows copies the pixels into our own array, top row first, 4 bytes each (BGRA).
      // (Reading the bitmap's memory directly crashed on some PCs.)
      BITMAPINFO bi = new BITMAPINFO();
      bi.biSize = 40; bi.biWidth = w; bi.biHeight = -h; bi.biPlanes = 1; bi.biBitCount = 32; bi.biCompression = 0;
      bi.colors = new uint[256];
      byte[] px = new byte[w * h * 4];
      IntPtr dc = GetDC(IntPtr.Zero);
      int lines;
      try { lines = GetDIBits(dc, hbm, 0, (uint)h, px, ref bi, 0); }
      finally { ReleaseDC(IntPtr.Zero, dc); }
      if (lines != h) return false;

      bool hasAlpha = false;
      for (int i = 3; i < px.Length; i += 4) { if (px[i] != 0) { hasAlpha = true; break; } }
      if (!hasAlpha) for (int i = 3; i < px.Length; i += 4) px[i] = 255;

      // The shell's pixels are premultiplied by their alpha.
      using (Bitmap img = new Bitmap(w, h, PixelFormat.Format32bppPArgb)) {
        BitmapData d = img.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb);
        try {
          for (int y = 0; y < h; y++)
            Marshal.Copy(px, y * w * 4, new IntPtr(d.Scan0.ToInt64() + (long)y * d.Stride), w * 4);
        } finally { img.UnlockBits(d); }
        img.Save(outPath, ImageFormat.Png);
      }
    } finally { DeleteObject(hbm); }
    return true;
  }
}
'@
} catch {
  # Some PCs (antivirus, a locked-down TEMP folder) block compiling this. Apps still list, without icons.
  $iconsOk = $false
  Warn 'icons' $_
} }

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# Leave out uninstallers, manuals, web links and the like that also live in the Start menu.
$skipName = '(?i)\b(uninstall|readme|read me|help|documentation|release notes|license|manual|website|changelog)\b'
$skipId = '(?i)(\.(url|txt|chm|pdf|html?|rtf|md|log|ini)$|^https?:)'

$sha = [System.Security.Cryptography.SHA1]::Create()
# Get-StartApps is missing or broken on some Windows 10 PCs. The Applications folder it reads
# (shell:AppsFolder) can be read directly instead.
$found = $null
try { $found = @(Get-StartApps) } catch { Warn 'Get-StartApps' $_ }
if (-not $found -or $found.Count -eq 0) {
  try {
    $folder = (New-Object -ComObject Shell.Application).NameSpace('shell:::{4234d49b-0245-4df3-b780-3893943456e1}')
    $found = @(foreach ($i in $folder.Items()) { [pscustomobject]@{ Name = $i.Name; AppID = $i.Path } })
  } catch { Warn 'AppsFolder' $_; $found = @() }
}

$apps = foreach ($a in $found) {
  if (-not $a.AppID -or -not $a.Name) { continue }
  if ($a.Name -match $skipName -or $a.AppID -match $skipId) { continue }
  $hash = ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($a.AppID))) -replace '-', '').Substring(0, 16).ToLower()
  $png = Join-Path $OutDir "$hash.png"
  if ($iconsOk -and -not (Test-Path $png)) {
    try { [void][LauncherIcon]::Save('shell:AppsFolder\' + $a.AppID, $png, 256) } catch {}
  }
  [pscustomobject]@{
    name  = $a.Name
    appId = $a.AppID
    icon  = $(if (Test-Path $png) { $png } else { $null })
  }
}
ConvertTo-Json -InputObject @($apps) -Compress
