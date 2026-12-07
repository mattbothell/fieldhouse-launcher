# StreamTV

(Formerly "Fieldhouse Launcher".) A Windows app that turns a PC into a Roku/Apple TV-style TV box, a companion to the
Fieldhouse sports app (separate private repo `mattbothell/fieldhouse`). Read README.md first.

Decisions already made with the owner:

- Starts with Windows, full screen over the desktop (not an Explorer shell replacement).
  With a mouse/keyboard attached it must be easy to leave: Exit button on mouse move,
  Ctrl+Shift+Q, Menu › Exit to Windows desktop.
- Remote: FLIRC USB receiver (remote buttons arrive as keyboard keys).
- Tiles: installed Start-menu apps plus websites (opened full screen in Edge, which plays
  protected video). No custom tile art.
- Two views: grid (banner for the selected app over a 6-column grid) and carousel (details
  large, row of cards where the selected one widens). Look: deep violet-charcoal #100E1A,
  violet accent #6C4DFF, white focus rings, Outfit type. Icon: TV screen with a play symbol
  (build/icon.svg). It must look standalone, not like part of Fieldhouse. The mockups were
  approved; show new visuals for approval before building them.
- Home: Ctrl+Shift+H and the Browser Home media key (home-key.ps1), shown in the top bar.
- The appId stays com.mattbothell.fieldhouse.launcher so the installer upgrades the old
  Fieldhouse Launcher in place; main.mjs copies its old settings folder over.

Status: v1 mostly worked on the owner's Windows PC. 1.1 (StreamTV rename, new look,
Browser Home) was built on a Mac and is untested on Windows. Check first:
1. App list and icons (`electron/windows-apps.ps1`, compiled C# via Add-Type).
2. Home (Ctrl+Shift+H, Browser Home) bringing StreamTV back over other apps.
3. Websites: Edge opens full screen, and Home closes it (taskkill of the Edge tree).
4. Launching apps via `explorer.exe shell:AppsFolder\<AppID>`.

Later: offer it as a download on fieldhousetv.app (in the Fieldhouse repo, `cloud/downloads.js`).

This repo is public (the Fieldhouse app repo stays private). Never commit secrets or personal details.
