// Loom helper: read-only view of recent Claude Code sessions on this machine.
// Serves the page and a small local API on 127.0.0.1 only. It never writes to the
// session records and never sends anything off the machine.
//   node server.mjs            then open http://localhost:8421
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = +process.env.PORT || 8421;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.LOOM_ROOT || path.join(os.homedir(), '.claude', 'projects');
const MAX_SESSIONS = 8, WINDOW_MS = 24 * 3600e3, TAIL = 1.5e6, KEEP = 30;
const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/sim.html': 'sim.html', '/tokens.css': 'tokens.css' };
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8' };

const clip = (s, n = 72) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const base = p => (p ? path.basename(String(p)) : '');

function toolEvent(b) {
  const i = b.input || {}, n = b.name || 'tool';
  if (n.startsWith('mcp__')) { const [, srv, ...rest] = n.split('__'); return { tool: rest.join('_') || srv, text: clip(srv.replace(/_/g, ' ')) }; }
  const text =
    n === 'Bash' ? i.description || 'shell command' :
    /^(Read|Edit|Write|NotebookEdit)$/.test(n) ? base(i.file_path || i.notebook_path) :
    /^(Grep|Glob)$/.test(n) ? i.pattern :
    n === 'Skill' ? i.skill :
    /^(Agent|Task)$/.test(n) ? i.description :
    n === 'WebSearch' ? i.query :
    n === 'WebFetch' ? (() => { try { return new URL(i.url).hostname; } catch { return ''; } })() : '';
  return { tool: n, text: clip(text) };
}

// one record line -> zero or more display events, plus title / folder updates
function parse(line, s, out) {
  let o; try { o = JSON.parse(line); } catch { return; }
  if (o.aiTitle) s.title = clip(o.aiTitle, 80);
  if (o.cwd) s.cwd = o.cwd;
  const t = Date.parse(o.timestamp) || Date.now(), side = !!o.isSidechain, c = o.message && o.message.content;
  if (o.type === 'assistant' && Array.isArray(c)) {
    for (const b of c) {
      if (b.type === 'tool_use') out.push({ t, kind: 'tool', side, ...toolEvent(b) });
      else if (b.type === 'text' && b.text && b.text.trim()) out.push({ t, kind: 'say', side, tool: 'reply', text: clip(b.text) });
    }
  } else if (o.type === 'user' && !o.isMeta && !side) {
    const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text) : [];
    for (const x of texts) if (x && x.trim() && !x.trim().startsWith('<') && !x.startsWith('This session is being continued')) out.push({ t, kind: 'ask', side, tool: 'you', text: clip(x) });
  }
}

function readRange(file, from, to) {
  const fd = fs.openSync(file, 'r');
  try { const buf = Buffer.alloc(to - from); fs.readSync(fd, buf, 0, to - from, from); return buf.toString('utf8'); }
  finally { fs.closeSync(fd); }
}

function recentFiles() {
  const found = [], now = Date.now();
  let dirs = []; try { dirs = fs.readdirSync(ROOT, { withFileTypes: true }); } catch { return found; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    let names = []; try { names = fs.readdirSync(path.join(ROOT, d.name)); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const file = path.join(ROOT, d.name, n);
      try { const st = fs.statSync(file); if (now - st.mtimeMs < WINDOW_MS) found.push({ file, id: n.slice(0, -6), mtime: st.mtimeMs, size: st.size }); } catch {}
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_SESSIONS);
}

const sessions = new Map();   // id -> { id, file, pos, carry, title, cwd, events, mtime }
const clients = new Set();
const send = (type, data) => { const m = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(m); };
const view = s => ({ id: s.id, title: s.title || '', project: base(s.cwd), mtime: s.mtime, events: s.events });

function open(f) {
  const s = { id: f.id, file: f.file, pos: f.size, carry: '', title: '', cwd: '', events: [], mtime: f.mtime };
  const from = Math.max(0, f.size - TAIL), lines = readRange(f.file, from, f.size).split('\n');
  if (from > 0) lines.shift();
  const out = []; for (const l of lines) if (l) parse(l, s, out);
  s.events = out.slice(-KEEP);
  if (!s.title && from > 0) {       // the title row may be further back
    const more = readRange(f.file, Math.max(0, f.size - 4e6), from), m = [...more.matchAll(/"aiTitle":"((?:[^"\\]|\\.)*)"/g)].pop();
    if (m) try { s.title = clip(JSON.parse('"' + m[1] + '"'), 80); } catch {}
  }
  sessions.set(s.id, s);
  return s;
}

function poll() {
  const files = recentFiles(), live = new Set(files.map(f => f.id));
  for (const id of sessions.keys()) if (!live.has(id)) { sessions.delete(id); send('gone', { id }); }
  for (const f of files) {
    let s = sessions.get(f.id);
    if (!s) { s = open(f); send('session', view(s)); continue; }
    s.mtime = f.mtime;
    if (f.size < s.pos) { s.pos = f.size; s.carry = ''; }
    if (f.size === s.pos) continue;
    const to = Math.min(f.size, s.pos + 4e6), lines = (s.carry + readRange(f.file, s.pos, to)).split('\n');
    s.pos = to; s.carry = lines.pop();
    const out = [], before = s.title;
    for (const l of lines) if (l) parse(l, s, out);
    s.events = s.events.concat(out).slice(-KEEP);
    if (s.title !== before) send('title', { id: s.id, title: s.title, project: base(s.cwd) });
    for (const ev of out.slice(-20)) send('event', { id: s.id, ev });
  }
}
for (const f of recentFiles()) open(f);
setInterval(() => { try { poll(); } catch (e) { console.error('poll failed:', e.message); } }, 800);
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);

http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  if (host !== 'localhost' && host !== '127.0.0.1') { res.writeHead(403).end('local only'); return; }
  const url = req.url.split('?')[0];
  if (url === '/api/sessions') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ now: Date.now(), sessions: [...sessions.values()].sort((a, b) => b.mtime - a.mtime).map(view) }));
  } else if (url === '/api/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(': hello\n\n'); clients.add(res); req.on('close', () => clients.delete(res));
  } else if (STATIC[url]) {
    fs.readFile(path.join(HERE, STATIC[url]), (err, data) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[STATIC[url].split('.').pop()], 'cache-control': 'no-store' }); res.end(data);
    });
  } else res.writeHead(404).end('not found');
}).listen(PORT, '127.0.0.1', () => console.log(`Loom is watching ${ROOT}\nOpen http://localhost:${PORT}`));
