// Loom helper: read-only view of recent Claude Code sessions on this machine.
// Serves the page and a small local API on 127.0.0.1 only. It never writes to the
// session records and never sends anything off the machine.
//   node server.mjs            then open http://localhost:8421
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startWatch } from './watch.mjs';
import { hunt } from './hunt.mjs';
import { install, installed, plan } from './install.mjs';

const PORT = +process.env.PORT || 8421;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/sim.html': 'sim.html', '/hunt.html': 'hunt.html', '/tokens.css': 'tokens.css' };
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8' };

const SELF = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`];
const SCRIPT = /\.(py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe|command)$/i;
const clients = new Set();
const send = (type, data) => { const m = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(m); };

const { sessions, view, root: ROOT } = startWatch(send);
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
  } else if (url === '/api/installed') {
    installed().then(list => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(list)); });
  } else if (url === '/api/plan' || url === '/api/install') {
    // Writes only happen for a JSON POST sent by this page itself, never for a request another site started.
    const origin = req.headers.origin || '';
    if (req.method !== 'POST' || !SELF.includes(origin) || !/^application\/json/.test(req.headers['content-type'] || '')) { res.writeHead(403).end('not allowed'); return; }
    let body = '';
    req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', async () => {
      const reply = (code, data) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
      try {
        const { full, dir, id } = JSON.parse(body);
        if (url === '/api/plan') { const p = await plan({ full, dir, id }); reply(200, { ...p, dest: undefined, files: p.files.length, scripts: p.files.filter(f => SCRIPT.test(f.rel)).length }); }
        else reply(200, await install({ full, dir, id }));
      } catch (e) { reply(e.expected ? 409 : 502, { why: e.expected ? e.message : 'GitHub could not be read: ' + e.message }); }
    });
  } else if (url === '/api/hunt') {        // one skill hunt per request, streamed as it goes
    const q = new URL(req.url, 'http://localhost').searchParams.get('q') || '';
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    let open = true; req.on('close', () => { open = false; });
    const say = (type, data) => { if (open) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); };
    hunt(q, (type, data) => say(type === 'error' ? 'fail' : type, data))
      .catch(e => say('fail', { why: e.message })).finally(() => { if (open) res.end(); });
  } else if (STATIC[url]) {
    fs.readFile(path.join(HERE, STATIC[url]), (err, data) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[STATIC[url].split('.').pop()], 'cache-control': 'no-store' }); res.end(data);
    });
  } else res.writeHead(404).end('not found');
}).listen(PORT, '127.0.0.1', () => console.log(`Loom is watching ${ROOT}\nOpen http://localhost:${PORT}`));
