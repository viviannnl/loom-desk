// Loom install: copy one skill folder from a public GitHub repo into ~/.claude/skills.
// It only ever writes inside that folder, never replaces a skill that is already there,
// and never runs anything it downloads.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { api } from './hunt.mjs';

export const SKILLS = process.env.LOOM_SKILLS || path.join(os.homedir(), '.claude', 'skills');
const MARK = '.loom-source.json';
const MAX_FILES = 300, MAX_FILE = 5e6, MAX_TOTAL = 20e6;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const enc = encodeURIComponent;
const fail = why => Object.assign(new Error(why), { expected: true });

// Every skill folder that is there now, and where Loom got it from if Loom put it there.
export async function installed() {
  const names = await fs.readdir(SKILLS, { withFileTypes: true }).catch(() => []);
  return Promise.all(names.filter(d => d.isDirectory() || d.isSymbolicLink()).map(async d => {
    let from = null;
    try { const m = JSON.parse(await fs.readFile(path.join(SKILLS, d.name, MARK), 'utf8')); from = `${m.repo}/${m.dir}`; } catch { /* not installed by Loom */ }
    return { id: d.name, from };
  }));
}

// What an install would write. Nothing is downloaded or written here.
export async function plan({ full, dir = '', id }) {
  if (!REPO.test(full || '')) throw fail('That is not a GitHub repo name.');
  if (!NAME.test(id || '') || id === '.' || id === '..') throw fail('That skill name cannot be used as a folder name.');
  if (dir.split('/').some(p => p === '..' || p === '.') || dir.startsWith('/') || dir.includes('\\')) throw fail('That skill path is not valid.');
  const repo = await api(`repos/${full}`);
  const head = await api(`repos/${full}/commits/${enc(repo.default_branch)}`);
  const tree = await api(`repos/${full}/git/trees/${head.sha}?recursive=1`);
  const pre = dir ? dir + '/' : '';
  const inside = tree.tree.filter(t => t.path.startsWith(pre) && t.path !== dir);
  if (!inside.some(t => t.path.toLowerCase() === (pre + 'SKILL.md').toLowerCase())) throw fail('There is no SKILL.md in that folder.');
  if (tree.truncated) throw fail('This repo is too large to read in full, so Loom will not install from it.');
  const files = [], skipped = [];
  for (const t of inside) {
    const rel = t.path.slice(pre.length), parts = rel.split('/');
    if (t.type === 'tree') continue;
    // Links, submodules and odd paths are left out: they could point outside the skill folder.
    if (t.type !== 'blob' || t.mode === '120000' || parts.some(p => !p || p === '..' || p === '.' || p === '.git') || rel.includes('\\') || rel === MARK) { skipped.push(rel); continue; }
    if (t.size > MAX_FILE) throw fail(`${rel} is larger than 5 MB.`);
    files.push({ rel, sha: t.sha, size: t.size, exec: t.mode === '100755' });
  }
  const total = files.reduce((a, f) => a + f.size, 0);
  if (files.length > MAX_FILES) throw fail(`This skill has ${files.length} files. Loom installs at most ${MAX_FILES}.`);
  if (total > MAX_TOTAL) throw fail('This skill is larger than 20 MB.');
  const dest = path.join(SKILLS, id);
  const taken = await fs.lstat(dest).then(() => true, () => false);
  return { full, dir, id, commit: head.sha, dest, shown: dest.replace(os.homedir(), '~'), taken, files, total, skipped: skipped.length,
    licence: repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : '' };
}

export async function install(req) {
  const p = await plan(req);
  if (p.taken) throw fail(`A skill named ${p.id} is already installed. Loom does not replace skills.`);
  await fs.mkdir(SKILLS, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(SKILLS, '.loom-tmp-'));
  try {
    const queue = [...p.files];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let f; (f = queue.shift());) {
        const out = path.resolve(tmp, f.rel);
        if (!out.startsWith(tmp + path.sep)) throw fail('A file path points outside the skill folder.');
        const blob = await api(`repos/${p.full}/git/blobs/${f.sha}`);
        await fs.mkdir(path.dirname(out), { recursive: true });
        await fs.writeFile(out, Buffer.from(blob.content, 'base64'), { mode: f.exec ? 0o755 : 0o644, flag: 'wx' });
      }
    }));
    await fs.writeFile(path.join(tmp, MARK), JSON.stringify({ repo: p.full, dir: p.dir, commit: p.commit, installed: new Date().toISOString(), by: 'loom-desk' }, null, 2) + '\n');
    await fs.rename(tmp, p.dest);        // fails if the name was taken in the meantime
  } catch (e) { await fs.rm(tmp, { recursive: true, force: true }); throw e; }
  return { id: p.id, shown: p.shown, files: p.files.length, commit: p.commit };
}
