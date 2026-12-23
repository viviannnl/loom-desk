// Loom hunt: find well-starred open-source agent skills on GitHub.
// Read-only. It talks to api.github.com through the `gh` CLI when that is installed and
// logged in (the token stays inside gh), and falls back to anonymous requests otherwise.
//   node hunt.mjs "video"       prints what it finds
import { execFile } from 'node:child_process';

const TOPICS = ['claude-skills', 'agent-skills', 'claude-code-skills'];
const MAX_AGE_MS = 540 * 864e5;      // skip repos with no push in about 18 months
const MIN_STARS = 5;
const CHECK = 24;                    // how many candidates get their file tree read
const SCRIPT = /\.(py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe|command)$/i;
const CACHE_MS = 60 * 60e3;
const cache = new Map();

let useGh = null;
function ghCli(path) {
  return new Promise((ok, no) => execFile('gh', ['api', '-H', 'Accept: application/vnd.github+json', path],
    { maxBuffer: 64e6 }, (err, out, errText) => err ? no(new Error((errText || err.message).trim().split('\n')[0])) : ok(JSON.parse(out))));
}
async function anon(path) {
  const r = await fetch('https://api.github.com/' + path, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'loom-desk' } });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub rate limit reached' : `GitHub answered ${r.status}`);
  return r.json();
}
export async function api(path) {
  if (useGh === null) useGh = await new Promise(ok => execFile('gh', ['auth', 'status'], err => ok(!err)));
  return useGh ? ghCli(path) : anon(path);
}
export const signedIn = async () => { await api('rate_limit').catch(() => {}); return !!useGh; };

const words = q => q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1);
const enc = encodeURIComponent;
const slim = r => ({
  full: r.full_name, owner: r.owner.login, name: r.name, url: r.html_url, desc: r.description || '',
  stars: r.stargazers_count, pushed: r.pushed_at, licence: r.license?.spdx_id && r.license.spdx_id !== 'NOASSERTION' ? r.license.spdx_id : '',
  topics: r.topics || [], branch: r.default_branch, fork: r.fork, archived: r.archived,
});

// Front matter of a SKILL.md: name and description only.
function front(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const out = {};
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^(name|description):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^[>|][+-]?$/.test(v) || v === '') { v = ''; while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) v += (v ? ' ' : '') + lines[++i].trim(); }
    out[kv[1]] = v.replace(/^["']|["']$/g, '');
  }
  return out;
}

async function inspect(repo, kw) {
  const tree = await api(`repos/${repo.full}/git/trees/${enc(repo.branch)}?recursive=1`);
  const files = tree.tree.filter(t => t.type === 'blob').map(t => t.path);
  const dirs = files.filter(p => /(^|\/)SKILL\.md$/i.test(p)).map(p => p.replace(/\/?SKILL\.md$/i, ''));
  if (!dirs.length) return null;
  const skills = dirs.map(dir => {
    const inside = dir ? files.filter(p => p.startsWith(dir + '/')) : files;
    const id = dir ? dir.split('/').pop() : repo.name;
    return { dir, id, files: inside.length, scripts: inside.filter(p => SCRIPT.test(p)).length,
      hit: kw.filter(w => id.toLowerCase().includes(w)).length };
  }).sort((a, b) => b.hit - a.hit || a.dir.length - b.dir.length);
  // Read the description of the few skills that best fit the search.
  await Promise.all(skills.slice(0, 3).map(async s => {
    try {
      const f = await api(`repos/${repo.full}/contents/${(s.dir ? s.dir + '/' : '') .split('/').map(enc).join('/')}SKILL.md?ref=${enc(repo.branch)}`);
      const fm = front(Buffer.from(f.content, 'base64').toString('utf8'));
      if (fm.name) s.name = fm.name;
      s.about = (fm.description || '').slice(0, 400);
    } catch { /* the card falls back to the repo description */ }
  }));
  return { skills: skills.slice(0, 40), count: skills.length, partial: !!tree.truncated };
}

// emit(type, data): source | found | drop | check | skill | done | error
export async function hunt(query, emit = () => {}) {
  const q = query.trim().slice(0, 80);
  const key = q.toLowerCase();
  const hit = cache.get(key);
  const replay = hit && Date.now() - hit.at < CACHE_MS;
  const log = replay ? null : [];
  const out = (type, data) => { log?.push([type, data]); emit(type, data); };
  if (replay) { for (const [t, d] of hit.log) emit(t, { ...d, cached: true }); return; }

  const kw = words(q);
  const term = kw.join(' ');
  const sources = [
    ...TOPICS.map(t => ({ id: 'topic', label: `topic:${t}`, path: `search/repositories?q=${enc(`${term} topic:${t}`.trim())}&sort=stars&per_page=30` })),
    { id: 'keyword', label: `"${term || 'skill'}" + skill`, path: `search/repositories?q=${enc(`${term} claude skill in:name,description,readme`.trim())}&sort=stars&per_page=30` },
    // Searching inside SKILL.md files only helps when there is a word to look for.
    ...(term ? [{ id: 'file', label: 'SKILL.md files', code: true, path: `search/code?q=${enc(`${term} filename:SKILL.md`)}&per_page=50` }] : []),
  ];
  const seen = new Map();
  let failed = 0;
  await Promise.all(sources.map(async s => {
    out('source', { id: s.id, label: s.label, state: 'start' });
    try {
      const r = await api(s.path);
      let repos;
      if (s.code) {            // code hits only carry a thin repo record, so look each repo up
        const names = [...new Set(r.items.map(i => i.repository.full_name))].filter(n => !seen.has(n)).slice(0, 15);
        repos = (await Promise.all(names.map(n => api(`repos/${n}`).catch(() => null)))).filter(Boolean);
      } else repos = r.items;
      let fresh = 0;
      for (const raw of repos) {
        const repo = slim(raw);
        if (seen.has(repo.full)) continue;
        seen.set(repo.full, repo); fresh++;
        repo.via = s.id;
        out('found', { full: repo.full, stars: repo.stars, via: s.id });
      }
      out('source', { id: s.id, label: s.label, state: 'done', count: fresh });
    } catch (e) { failed++; out('source', { id: s.id, label: s.label, state: 'error', why: e.message }); }
  }));
  if (failed === sources.length) { emit('error', { why: 'GitHub could not be reached' }); return; }

  const now = Date.now(), keep = [];
  for (const r of seen.values()) {
    const why = r.fork ? 'fork' : r.archived ? 'archived' : now - Date.parse(r.pushed) > MAX_AGE_MS ? 'stale' : r.stars < MIN_STARS ? 'few stars' : '';
    if (why) out('drop', { full: r.full, why }); else keep.push(r);
  }
  // With a search term, repos that mention it (or whose SKILL.md does) go first; stars order the rest.
  const fit = r => { const hay = `${r.name} ${r.desc} ${r.topics.join(' ')}`.toLowerCase(); return kw.filter(w => hay.includes(w)).length + (r.via === 'file' ? 1 : 0); };
  for (const r of keep) r.fit = fit(r);
  keep.sort((a, b) => (b.fit > 0) - (a.fit > 0) || b.stars - a.stars);
  for (const r of keep.splice(CHECK)) out('drop', { full: r.full, why: 'below the top ' + CHECK });

  let kept = 0;
  await Promise.all(keep.map(async repo => {
    out('check', { full: repo.full });
    try {
      const found = await inspect(repo, kw);
      if (!found) { out('drop', { full: repo.full, why: 'no SKILL.md' }); return; }
      // Keep it only if the repo or its best-fitting skills mention at least half of the search words.
      const hay = `${repo.name} ${repo.desc} ${repo.topics.join(' ')} ${found.skills.slice(0, 3).map(s => `${s.id} ${s.about || ''}`).join(' ')}`.toLowerCase();
      if (kw.filter(w => hay.includes(w)).length < Math.ceil(kw.length / 2)) { out('drop', { full: repo.full, why: 'off topic' }); return; }
      kept++;
      const { fork, archived, ...card } = repo;
      out('skill', { ...card, ...found });
    } catch (e) { out('drop', { full: repo.full, why: 'could not read files' }); }
  }));
  out('done', { query: q, kept, looked: seen.size });
  if (log) cache.set(key, { at: Date.now(), log });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t0 = Date.now(), cards = [], drops = {};
  await hunt(process.argv[2] || '', (t, d) => {
    if (t === 'skill') cards.push(d);
    else if (t === 'drop') drops[d.why] = (drops[d.why] || 0) + 1;
    else if (t === 'source' && d.state !== 'start') console.log(`  ${d.label}: ${d.state === 'done' ? d.count + ' new' : 'failed, ' + d.why}`);
    else if (t === 'error') console.log('error:', d.why);
  });
  cards.sort((a, b) => b.stars - a.stars);
  for (const c of cards) {
    const s = c.skills[0];
    console.log(`\n★ ${c.stars}  ${c.full}  [${c.licence || 'no licence'}]  pushed ${c.pushed.slice(0, 10)}  via ${c.via}`);
    console.log(`   ${c.desc.slice(0, 110)}`);
    console.log(`   ${c.count} skill(s)${c.partial ? '+' : ''}; best fit: ${s.dir || '(repo root)'}  scripts:${s.scripts}  ${s.about ? '— ' + s.about.slice(0, 120) : ''}`);
  }
  console.log(`\n${cards.length} kept, dropped:`, drops, `in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
