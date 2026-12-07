// StreamTV: turns a Windows PC into a TV box. A full-screen home screen of apps
// (installed Windows apps and websites), driven by an IR remote through a FLIRC
// receiver, which reaches Windows as ordinary keys.
//
// The pieces here:
//   - one full-screen window (src/), started with Windows
//   - finding installed apps and their icons (windows-apps.ps1) and launching them
//   - websites open in a full-screen Microsoft Edge window (Edge plays the protected
//     video streaming sites use, which a plain Electron window can't)
//   - system-wide Home keys that bring StreamTV back from any app: Ctrl+Shift+H (an
//     Electron shortcut) and the Browser Home key (through input-helper.ps1)
//   - the remote keyboard: over any app, Browser Search or Ctrl+Shift+K opens a keyboard
//     the remote can use; Done types the text into that app (input-helper.ps1 does the typing)
import { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, net, protocol, screen, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';
const DEV_URL = process.env.LAUNCHER_DEV_URL; // the Vite dev server, while developing

// One launcher at a time: starting it again just brings it forward.
if (!app.requestSingleInstanceLock()) app.exit(0);

// Let the remote's media keys reach us rather than Windows' media overlay, and let
// sounds play without a click.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([{ scheme: 'fhicon', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const dataDir = app.getPath('userData');
// Before it was StreamTV it was "Fieldhouse Launcher": bring its tiles, icons and website
// sign-ins over the first time.
const oldDataDir = join(app.getPath('appData'), 'Fieldhouse Launcher');
if (!existsSync(join(dataDir, 'launcher.json')) && existsSync(join(oldDataDir, 'launcher.json'))) {
  try {
    cpSync(oldDataDir, dataDir, { recursive: true, force: false, errorOnExist: false });
  } catch {}
}
const iconDir = join(dataDir, 'icons');
const configPath = join(dataDir, 'launcher.json');
mkdirSync(iconDir, { recursive: true });

// --- Saved state -------------------------------------------------------------

const DEFAULTS = {
  tiles: [], // { id, kind: 'app' | 'web', name, appId?, url?, icon?, color? }
  view: 'grid', // or 'carousel'
  keys: {}, // learned remote buttons: { [KeyboardEvent.key]: action }
  homeKey: 'Ctrl+Shift+H', // system-wide: brings StreamTV back from any app
  autostart: true, // start with Windows
  keyboard: 'abc', // the pop-up keyboard's layout: 'abc' or 'qwerty'
};

function readConfig() {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(configPath, 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}
let config = readConfig();
function saveConfig(patch) {
  config = { ...config, ...patch };
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  return config;
}

// --- The window --------------------------------------------------------------

/** @type {BrowserWindow} */
let win;
function createWindow() {
  const { bounds } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    ...bounds,
    fullscreen: true,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#12100E',
    title: 'StreamTV',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, preload: join(here, 'preload.cjs') },
  });
  win.setMenu(null);
  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
  // Nothing opens new windows from the home screen.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Some remotes' Back button arrives as a Windows app command rather than a key.
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') send('key', 'back');
  });
  // Once a launched app takes the screen, the "Opening…" overlay can go.
  win.on('blur', () => send('launched'));
  win.on('closed', () => (win = null));
  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(join(here, '..', 'dist', 'index.html'));
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

/** Brings the launcher back to the front, over whatever app is open. */
function goHome() {
  if (!win) return createWindow();
  closeKeyboard();
  closeWebsite();
  if (win.isMinimized()) win.restore();
  // Windows only lets the front app hand over the screen, but a hotkey press counts as
  // the user asking, and a brief always-on-top makes sure it sticks.
  win.setAlwaysOnTop(true, 'screen-saver');
  win.show();
  win.setFullScreen(true);
  win.focus();
  win.moveTop();
  setTimeout(() => win?.setAlwaysOnTop(false), 400);
  send('home');
}

// --- Finding installed apps --------------------------------------------------

/** The average colour of an icon's visible pixels, darkened, for its tile. */
function tileColor(img) {
  const { width, height } = img.getSize();
  if (!width || !height) return null;
  const px = img.toBitmap(); // BGRA
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a < 200) continue;
    const pb = px[i], pg = px[i + 1], pr = px[i + 2];
    const max = Math.max(pr, pg, pb), min = Math.min(pr, pg, pb);
    // Colourful pixels count more than greys, so the tile takes the icon's colour.
    const w = 1 + ((max - min) / 255) * 6;
    r += pr * w; g += pg * w; b += pb * w; n += w;
  }
  if (!n) return null;
  const f = 0.55; // dark enough for white text and a bright icon
  const hex = (v) => Math.round((v / n) * f).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function iconInfo(file) {
  if (!file || !existsSync(file)) return {};
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) return {};
  return { icon: `fhicon://icons/${basename(file)}`, color: tileColor(img) };
}

/** Every app in the Start menu (desktop programs and Microsoft Store apps), with icons. */
async function listApps() {
  if (!WIN) return SAMPLE_APPS;
  const script = join(here, 'windows-apps.ps1');
  // PowerShell's own error reports run to pages, so the whole report goes in a file and the
  // screen shows its first line and where the file is.
  const log = join(dataDir, 'list-apps-log.txt');
  const fail = (detail) => {
    try { writeFileSync(log, `${new Date().toISOString()}\n${detail}\n`); } catch {}
    const first = String(detail).split(/\r?\n/).find((l) => l.trim()) ?? 'unknown error';
    return new Error(`${first.trim().slice(0, 200)} (full details: ${log})`);
  };
  const run = (extra) =>
    new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-OutDir', iconDir, ...extra],
        { windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 120000 },
        (err, stdout, stderr) => (err ? reject(`${err.message}\n${stderr ?? ''}`) : resolve({ stdout, stderr })),
      );
    });
  let result;
  try {
    result = await run([]);
  } catch (first) {
    // Reading an app's icon can crash PowerShell outright on some PCs (seen on Windows 10),
    // so try once more without icons: tiles then show the app's name.
    try {
      result = await run(['-NoIcons']);
      result.stderr = `With icons it failed, so apps are listed without them:\n${first}\n${result.stderr ?? ''}`;
    } catch (second) {
      throw fail(`${second}\n\nWith icons:\n${first}`);
    }
  }
  const out = result.stdout;
  // Problems it got past (no icons, the backup way of finding apps) are kept too.
  try { if (result.stderr?.trim()) writeFileSync(log, `${new Date().toISOString()}\n${result.stderr}\n`); } catch {}
  let list;
  try {
    list = JSON.parse(out.replace(/^\uFEFF/, '').trim() || '[]');
  } catch (e) {
    throw fail(`Couldn't read the app list: ${e.message}\n${out}`);
  }
  return (Array.isArray(list) ? list : [list])
    .map((a) => ({ name: a.name, appId: a.appId, ...iconInfo(a.icon) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// For trying the launcher on a Mac while developing.
const SAMPLE_APPS = ['Fieldhouse TV', 'Kodi', 'Plex', 'Spotify', 'Steam', 'VLC media player'].map((name) => ({ name, appId: name }));

// --- Launching -----------------------------------------------------------------

function edgePath() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const r of roots) {
    const p = join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    if (existsSync(p)) return p;
  }
  return null;
}

/** The open website's Edge window, closed when the launcher comes back. */
let website = null;
function closeWebsite() {
  if (website && website.exitCode === null) {
    // Edge runs several processes; end the whole tree.
    execFile('taskkill', ['/PID', String(website.pid), '/T', '/F'], { windowsHide: true }, () => {});
  }
  website = null;
}

let launchFallback;
async function launch(tile) {
  clearTimeout(launchFallback);
  if (tile.kind === 'web') {
    if (!/^https?:\/\//i.test(tile.url)) {
      // Other links (steam://open/bigpicture and the like) go to the app that owns them.
      await shell.openExternal(tile.url);
    } else {
      const edge = WIN && edgePath();
      if (!edge) {
        await shell.openExternal(tile.url);
      } else {
        closeWebsite();
        // Its own Edge profile, so sign-ins on the TV stay put and don't mix with the PC's
        // own browser, and closing it doesn't close anyone's tabs.
        website = spawn(
          edge,
          [
            `--app=${tile.url}`,
            '--start-fullscreen',
            `--user-data-dir=${join(dataDir, 'edge-profile')}`,
            '--no-first-run',
            '--no-default-browser-check',
            '--autoplay-policy=no-user-gesture-required',
          ],
          { detached: true, stdio: 'ignore' },
        );
        website.on('error', () => (website = null));
        website.unref();
      }
    }
  } else if (WIN) {
    // Start-menu apps of both kinds open through the shell's Apps folder.
    spawn('explorer.exe', [`shell:AppsFolder\\${tile.appId}`], { detached: true, stdio: 'ignore' }).unref();
  } else {
    await new Promise((r) => setTimeout(r, 1500));
  }
  // If the app opened behind us (or not at all), step aside after a while rather than
  // sitting on "Opening…"; Home brings the launcher back.
  launchFallback = setTimeout(() => {
    if (win?.isFocused()) {
      send('launched');
      if (WIN) win.minimize();
    }
  }, 12000);
  return { ok: true };
}

// --- Website icons ---------------------------------------------------------------

/** The site's own app icon (apple-touch-icon), saved for its tile. */
async function websiteIcon(url) {
  let origin;
  try {
    origin = new URL(url).origin;
    if (!/^https?:/.test(origin)) return {};
  } catch {
    return {};
  }
  const file = join(iconDir, `web-${createHash('sha1').update(origin).digest('hex').slice(0, 16)}.png`);
  if (!existsSync(file)) {
    for (const path of ['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/favicon.ico']) {
      try {
        const res = await net.fetch(origin + path, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) continue;
        const img = nativeImage.createFromBuffer(Buffer.from(await res.arrayBuffer()));
        if (img.isEmpty() || img.getSize().width < 32) continue;
        writeFileSync(file, img.toPNG());
        break;
      } catch {}
    }
  }
  return iconInfo(file);
}

// --- Fieldhouse's live games, for its top shelf -------------------------------------

const LEAGUES = [
  ['football', 'nfl'],
  ['basketball', 'nba'],
  ['baseball', 'mlb'],
  ['hockey', 'nhl'],
  ['football', 'college-football'],
  ['basketball', 'mens-college-basketball'],
];
async function games() {
  const results = await Promise.allSettled(
    LEAGUES.map(async ([sport, league]) => {
      const res = await net.fetch(`https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/scoreboard`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.events ?? []).map((ev) => {
        const comp = ev.competitions?.[0];
        const away = comp?.competitors?.find((c) => c.homeAway === 'away')?.team;
        const home = comp?.competitors?.find((c) => c.homeAway === 'home')?.team;
        const state = ev.status?.type?.state;
        return {
          id: ev.id,
          league: league.toUpperCase().replace(/-/g, ' '),
          title: away && home ? `${away.shortDisplayName} at ${home.shortDisplayName}` : ev.shortName,
          status: ev.status?.type?.shortDetail ?? '',
          live: state === 'in',
          upcoming: state === 'pre',
          start: ev.date,
          colors: [away?.color, home?.color].map((c) => (c ? `#${c}` : '#3A3631')),
        };
      });
    }),
  );
  const all = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const live = all.filter((g) => g.live);
  const soon = all.filter((g) => g.upcoming).sort((a, b) => a.start.localeCompare(b.start));
  return [...live, ...soon].slice(0, 8);
}

// --- Shortcuts -----------------------------------------------------------------

const KEYBOARD_KEY = 'Ctrl+Shift+K';

/** Ctrl+Shift+H (or the learned Home key) and Ctrl+Shift+K, anywhere in Windows. */
function registerShortcuts(homeAccel = config.homeKey) {
  globalShortcut.unregisterAll();
  try {
    globalShortcut.register(KEYBOARD_KEY, () => (helper ? helperSend('keyboard') : openKeyboard(null, '')));
  } catch {}
  if (!homeAccel) return false;
  try {
    return globalShortcut.register(homeAccel, goHome);
  } catch {
    return false;
  }
}

// --- Windows helper (input-helper.ps1) ----------------------------------------------

/** Media keys Electron can't take (Browser Home, Browser Search), and typing into other apps. */
let helper = null;
let quitting = false;
function startHelper(delay = 0) {
  if (!WIN || quitting) return;
  setTimeout(() => {
    if (quitting) return;
    helper = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'input-helper.ps1'), '-ParentPid', String(process.pid)],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    createInterface({ input: helper.stdout }).on('line', (raw) => {
      const [cmd, a, b] = raw.trim().split(' ');
      if (cmd === 'home') goHome();
      else if (cmd === 'keyboard') openKeyboard(a, b ? Buffer.from(b, 'base64').toString('utf8') : '');
      else if (cmd === 'type-failed') goHome();
    });
    helper.on('exit', () => {
      helper = null;
      startHelper(10000);
    });
    helper.on('error', () => {});
    helper.stdin.on('error', () => {});
  }, delay);
}
function helperSend(line) {
  if (helper?.stdin.writable) helper.stdin.write(line + '\n');
}

// --- Remote keyboard ------------------------------------------------------------------

/** A see-through window over the whole screen holding the keyboard (src/Keyboard.tsx). */
let kbWin = null;
let kbTarget = null; // the window to type into
function createKeyboardWindow() {
  kbWin = new BrowserWindow({
    ...screen.getPrimaryDisplay().bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    skipTaskbar: true,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: 'StreamTV keyboard',
    webPreferences: { contextIsolation: true, sandbox: true, preload: join(here, 'preload.cjs') },
  });
  kbWin.setMenu(null);
  // Above full-screen apps and websites too.
  kbWin.setAlwaysOnTop(true, 'screen-saver');
  kbWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  kbWin.webContents.on('will-navigate', (e) => e.preventDefault());
  kbWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      closeKeyboard(true);
    }
  });
  if (DEV_URL) kbWin.loadURL(`${DEV_URL}?keyboard`);
  else kbWin.loadFile(join(here, '..', 'dist', 'index.html'), { search: 'keyboard' });
}

function openKeyboard(target, appName) {
  // StreamTV's own screens have their own keyboard.
  if (!kbWin || kbWin.isVisible() || win?.isFocused()) return;
  kbTarget = target;
  kbWin.setBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds);
  kbWin.webContents.send('keyboard:open', appName || 'this app', config.keyboard === 'qwerty' ? 'qwerty' : 'abc');
  kbWin.show();
  kbWin.setAlwaysOnTop(true, 'screen-saver');
  kbWin.focus();
  kbWin.moveTop();
}

/** Hides the keyboard; with giveBack, puts the app it was over back in front. */
function closeKeyboard(giveBack = false) {
  if (!kbWin?.isVisible()) return;
  kbWin.hide();
  if (giveBack && kbTarget) helperSend(`front ${kbTarget}`);
}

ipcMain.handle('keyboard:done', (_e, text) => {
  const target = kbTarget;
  closeKeyboard();
  if (target && text) helperSend(`type ${target} ${Buffer.from(String(text), 'utf8').toString('base64')}`);
  else if (target) helperSend(`front ${target}`);
});
ipcMain.handle('keyboard:cancel', () => closeKeyboard(true));

// --- Power ---------------------------------------------------------------------

function power(action) {
  if (action === 'quit') return app.quit();
  if (!WIN) return;
  if (action === 'sleep') {
    execFile('powershell.exe', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)"], { windowsHide: true }, () => {});
  } else if (action === 'restart') {
    execFile('shutdown.exe', ['/r', '/t', '0'], { windowsHide: true }, () => {});
  } else if (action === 'shutdown') {
    execFile('shutdown.exe', ['/s', '/t', '0'], { windowsHide: true }, () => {});
  }
}

// --- IPC -------------------------------------------------------------------------

ipcMain.handle('state', () => ({
  config,
  autostart: app.getLoginItemSettings().openAtLogin,
  homeKeyWorks: globalShortcut.isRegistered(config.homeKey),
  version: app.getVersion(),
  windows: WIN,
}));
ipcMain.handle('save', (_e, patch) => saveConfig(patch));
ipcMain.handle('list-apps', () => listApps());
ipcMain.handle('launch', (_e, tile) => launch(tile));
ipcMain.handle('website-icon', (_e, url) => websiteIcon(url));
ipcMain.handle('games', () => games().catch(() => []));
ipcMain.handle('set-autostart', (_e, on) => {
  saveConfig({ autostart: !!on });
  app.setLoginItemSettings({ openAtLogin: !!on });
  return app.getLoginItemSettings().openAtLogin;
});
ipcMain.handle('pause-home-key', () => registerShortcuts(null));
ipcMain.handle('set-home-key', (_e, accel) => {
  if (registerShortcuts(accel)) {
    saveConfig({ homeKey: accel });
    return true;
  }
  registerShortcuts(config.homeKey); // that one didn't take; keep the old one
  return false;
});
ipcMain.handle('power', (_e, action) => power(action));

// --- Start-up ---------------------------------------------------------------------

app.on('second-instance', goHome);
app.on('window-all-closed', () => app.quit());
// Set before windows close, so the keyboard window lets itself be closed.
app.on('before-quit', () => (quitting = true));
app.on('will-quit', () => {
  quitting = true;
  globalShortcut.unregisterAll();
  helper?.kill();
});

app.whenReady().then(() => {
  protocol.handle('fhicon', (req) => net.fetch(pathToFileURL(join(iconDir, basename(new URL(req.url).pathname))).toString()));
  // The installed app starts with Windows unless Menu › Start with Windows turned it off.
  // Set on every start, so it follows the app when an update moves it.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: config.autostart !== false });
  registerShortcuts();
  startHelper();
  createWindow();
  createKeyboardWindow();
});
