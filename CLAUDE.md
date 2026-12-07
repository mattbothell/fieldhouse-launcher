# Fieldhouse Launcher

A Windows app that turns a PC into a Roku/Apple TV-style TV box, a companion to the
Fieldhouse sports app (separate private repo `mattbothell/fieldhouse`). Read README.md first.

Decisions already made with the owner:

- Starts with Windows, full screen over the desktop (not an Explorer shell replacement).
  With a mouse/keyboard attached it must be easy to leave: Exit button on mouse move,
  Ctrl+Shift+Q, Menu › Exit to Windows desktop.
- Remote: FLIRC USB receiver (remote buttons arrive as keyboard keys).
- Tiles: installed Start-menu apps plus websites (opened full screen in Edge, which plays
  protected video). No custom tile art.
- Two views: grid (Apple TV style, top shelf) and carousel. Look: "Ember" (near-black,
  off-white, amber #F2A541, Space Grotesk headings). Mockups were approved; show new
  visuals for approval before building them.

Status: v1 was built on a Mac and has **not been run on Windows yet**. Check first:
1. App list and icons (`electron/windows-apps.ps1`, compiled C# via Add-Type).
2. The Home key (Ctrl+Shift+H) bringing the launcher back over other apps.
3. Websites: Edge opens full screen, and Home closes it (taskkill of the Edge tree).
4. Launching apps via `explorer.exe shell:AppsFolder\<AppID>`.

Later: offer it as a download on fieldhousetv.app (in the Fieldhouse repo, `cloud/downloads.js`).

This repo is public (the Fieldhouse app repo stays private). Never commit secrets or personal details.
