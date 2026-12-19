// Loom as a desktop pet. A transparent, click-through window covers the main
// display; a small Swift helper reports where windows are; Loom sits on the top
// edge of the frontmost terminal window.
const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain } = require('electron');
const { spawn, execFile } = require('node:child_process');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');

const TERMINALS = ['Terminal', 'iTerm2', 'Ghostty', 'Warp', 'kitty', 'Alacritty', 'WezTerm', 'Hyper'];
const COLORS = [['Magenta', 320], ['Orchid', 300], ['Blue', 255], ['Sky', 230], ['Teal', 195], ['Mint', 170], ['Green', 150], ['Lime', 125], ['Amber', 75], ['Orange', 50], ['Coral', 30], ['Rose', 5], ['Sakura', 355, 'sakura']];
let quitting = false;
let win, tray, helper, lastReport = null, sleeping = false, color = 'Sakura';
const prefsFile = () => path.join(app.getPath('userData'), 'prefs.json');
try { const c = JSON.parse(fs.readFileSync(prefsFile(), 'utf8')).color; if (COLORS.some(x => x[0] === c)) color = c; } catch {}
const look = n => { const c = COLORS.find(x => x[0] === n) || COLORS[12]; return { hue: c[1], tone: c[2] || '' }; };
let lastWindows = [], where = new Map(), locateInfo = {};
const misses = new Map();   // where: session id -> { win, tab, selected }

/* ---- which session is in which Terminal tab ----
   ~/.claude/sessions/<pid>.json says which process runs which session; ps says which terminal
   device a process is on; Terminal says which tab is on which device and where the tab is. */
const key = t => String(t || '').replace(/ — \d+×\d+$/, '').replace(/[^\p{L}\p{N}]/gu, '');
const run = (cmd, args) => new Promise(res => execFile(cmd, args, { timeout: 5000 }, (err, out) => res(err ? '' : out)));
let latestTabs = null, tabWatcher = null, ttyOf = new Map();
function watchTabs() {
  tabWatcher = spawn('osascript', ['-l', 'JavaScript', path.join(__dirname, 'tabs.jxa.js'), 'watch'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let carry = '';
  tabWatcher.stdout.on('data', chunk => {
    const lines = (carry + chunk).split('\n'); carry = lines.pop();
    const line = lines.pop(); if (!line) return;
    try { latestTabs = JSON.parse(line); locate().catch(() => {}); } catch {}
  });
  tabWatcher.on('exit', () => { tabWatcher = null; if (!quitting) setTimeout(watchTabs, 5000); });
}
async function locate() {
  const t = latestTabs; if (!t) { locateInfo = { error: 'no answer from Terminal yet' }; return; }
  const dirFiles = (() => { try { return fs.readdirSync(path.join(os.homedir(), '.claude', 'sessions')); } catch { return []; } })();
  if (dirFiles.some(f => /^\d+\.json$/.test(f) && !ttyOf.has(f.slice(0, -5)))) {     // a process we have not seen: ask ps once
    const psOut = await run('ps', ['-Ao', 'pid=,tty=']);
    ttyOf = new Map(psOut.trim().split('\n').map(l => l.trim().split(/\s+/)).filter(a => a[1] && a[1] !== '??').map(a => [a[0], '/dev/' + a[1]]));
    for (const f of dirFiles) { const pid = f.slice(0, -5); if (/^\d+$/.test(pid) && !ttyOf.has(pid)) ttyOf.set(pid, null); }
  }
  // session files: which process runs which session, and what the session is called
  const procs = [], dir = path.join(os.homedir(), '.claude', 'sessions');
  let files = []; try { files = fs.readdirSync(dir).filter(f => /^\d+\.json$/.test(f)); } catch {}
  for (const f of files) {
    try { const o = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), tty = ttyOf.get(String(o.pid)); if (tty && o.sessionId) procs.push({ id: o.sessionId, tty, name: key(o.name) }); } catch {}
  }
  const tabs = t.wins.flatMap(w => { const rect = { x: w.pos[0], y: w.pos[1], w: w.size[0], h: w.size[1] };
    return w.tabs.length ? w.tabs.map(b => ({ k: key(b.title), win: rect, tab: { x: b.pos[0], y: b.pos[1], w: b.size[0], h: b.size[1] }, selected: b.sel }))
                         : [{ k: key(w.title), win: rect, tab: null, selected: true }]; });
  const next = new Map();
  for (const p of procs) {
    // first by the tab's full title as Terminal reports it for that device, then by the session's name
    const term = t.term.find(x => x.tty === p.tty), k = term ? key(term.name) : '';
    let hit = k && tabs.filter(b => b.k === k || b.k.endsWith(k) || k.endsWith(b.k));
    if (!hit || hit.length !== 1) { const byName = p.name ? tabs.filter(b => b.k.includes(p.name)) : []; if (byName.length === 1) hit = byName; }
    if (hit && hit.length >= 1) next.set(p.id, hit[0]);
    else if (where.has(p.id) && (misses.get(p.id) || 0) < 3) { next.set(p.id, where.get(p.id)); misses.set(p.id, (misses.get(p.id) || 0) + 1); continue; }   // keep the last known place for a few rounds
    misses.delete(p.id);
  }
  if (next.size < where.size) console.error(`locate: ${next.size} of ${procs.length} sessions placed (${tabs.length} tabs seen)`);
  where = next;
  locateInfo = { tabs: tabs.length, running: procs.length, sessions: next.size, axError: t.axError, termError: t.termError };
}
function touchPoint(id) {
  const s = where.get(id); if (!s) return null;
  const d = screen.getPrimaryDisplay().bounds;
  const p = s.selected || !s.tab
    ? { x: s.win.x + s.win.w * (.1 + Math.random() * .5), y: s.win.y + s.win.h - 50 - Math.random() * 80 }   // where the newest output is
    : { x: s.tab.x + s.tab.w / 2, y: s.tab.y + s.tab.h / 2 };                                                  // a tab in the background
  const topmost = lastWindows.find(o => o.pid !== process.pid && p.x > o.x && p.x < o.x + o.w && p.y > o.y && p.y < o.y + o.h);
  if (!topmost || !TERMINALS.includes(topmost.owner)) return null;   // that spot is covered or off screen
  return { x: p.x - d.x, y: p.y - d.y };
}
async function startSessions() {
  const { startWatch } = await import(pathToFileURL(path.join(__dirname, '..', 'watch.mjs')).href);
  startWatch((type, data) => {
    if (type !== 'event' || sleeping || !win || win.isDestroyed()) return;
    const p = touchPoint(data.id); if (!p) return;
    const tool = (data.ev.side ? '↳ ' : '') + data.ev.tool;
    win.webContents.send('touch', { ...p, label: tool.length > 22 ? tool.slice(0, 21) + '…' : tool });
  });
  watchTabs();
}

function perch(windows, d) {
  // frontmost terminal window whose top-right edge is not under another window
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    if (!TERMINALS.includes(w.owner)) continue;
    const px = w.x + w.w - Math.min(110, w.w * .25), py = w.y;
    if (px < d.x || px > d.x + d.width || py < d.y || py > d.y + d.height) continue;
    const covered = windows.slice(0, i).some(o => o.pid !== process.pid && px > o.x && px < o.x + o.w && py + 3 > o.y && py + 3 < o.y + o.h);
    if (!covered) return { x: px - d.x, y: py - d.y, win: { id: w.id, x: w.x - d.x, y: w.y - d.y, w: w.w, h: w.h, owner: w.owner } };
  }
  return null;
}

function startHelper() {
  const bin = path.join(__dirname, 'bin', 'winpos');
  if (!fs.existsSync(bin)) { console.error('Missing bin/winpos. Run: npm run build-helper'); return; }
  helper = spawn(bin, [], { stdio: ['ignore', 'pipe', 'inherit'] });
  let carry = '';
  helper.stdout.on('data', chunk => {
    const lines = (carry + chunk).split('\n'); carry = lines.pop();
    const line = lines.pop(); if (!line || !win || win.isDestroyed()) return;
    let windows; try { windows = JSON.parse(line); } catch { return; }
    lastWindows = windows;
    const d = screen.getPrimaryDisplay();
    win.webContents.send('state', { perch: perch(windows, d.bounds), top: d.workArea.y - d.bounds.y, bottom: d.workArea.y + d.workArea.height - d.bounds.y });
  });
  helper.on('exit', () => { helper = null; });
}

function menu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: sleeping ? 'Wake up' : 'Sleep', click: () => { sleeping = !sleeping; win.webContents.send('set', { sleeping }); menu(); } },
    { label: 'Colour', submenu: COLORS.map(([n]) => ({ label: n, type: 'radio', checked: n === color, click: () => { color = n; win.webContents.send('set', look(n)); try { fs.writeFileSync(prefsFile(), JSON.stringify({ color })); } catch {} } })) },
    { type: 'separator' },
    { label: 'Quit Loom', click: () => app.quit() },
  ]));
}

app.whenReady().then(() => {
  if (app.dock) app.dock.hide();
  const d = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    ...d.bounds, transparent: true, frame: false, resizable: false, movable: false, focusable: false, hasShadow: false,
    skipTaskbar: true, roundedCorners: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'pet.html'), { query: process.env.LOOM_FPS ? { fps: process.env.LOOM_FPS } : {} });
  win.webContents.once('did-finish-load', () => win.webContents.send('set', look(color)));
  win.once('ready-to-show', () => { win.showInactive(); startHelper(); startSessions().catch(e => console.error('sessions:', e.message)); });

  tray = new Tray(nativeImage.createEmpty()); tray.setTitle('Loom'); menu();

  ipcMain.on('solid', (_e, on) => { if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(!on, { forward: true }); });
  ipcMain.on('report', (_e, o) => { lastReport = o; });

  // test hook: LOOM_SHOT=/path/out.png saves what the overlay drew, plus its state, then quits
  if (process.env.LOOM_TOUCH_ALL) setTimeout(() => {      // test hook: touch every placed session once
    for (const id of where.keys()) { const p = touchPoint(id); if (p) win.webContents.send('touch', { ...p, label: id.slice(0, 8) }); }
  }, 3200);
  if (process.env.LOOM_SHOT) setTimeout(async () => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(process.env.LOOM_SHOT, img.toPNG());
    fs.writeFileSync(process.env.LOOM_SHOT + '.json', JSON.stringify({ report: lastReport, locateInfo, where: [...where].map(([k, v]) => [k.slice(0, 8), v.selected, v.tab && v.tab.x]), bounds: win.getBounds(), display: d.bounds }, null, 1));
    app.quit();
  }, +process.env.LOOM_SHOT_MS || 4000);
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { quitting = true; if (helper) helper.kill(); if (tabWatcher) tabWatcher.kill(); });
