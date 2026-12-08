// A local copy of the gate's seven checks (RULES.txt, "The gate"), run against out/ before submitting.
import { readFileSync, readdirSync, lstatSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';

const OUT = process.argv[2] ?? 'out';
const SNAP = JSON.parse(readFileSync(process.argv[3] ?? 'D:/You/PROJECT/makefun/token-radar-01-kit/input/snapshot.json', 'utf8'));
const slugs = new Set(SNAP.protocols.map((p) => p.slug));
const watch = new Set(SNAP.watchlist);
const rows = [];
const fail = (check, detail) => { rows.push({ ok: false, check, detail }); };
const pass = (check, detail) => { rows.push({ ok: true, check, detail }); };

const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const TEXT = /\.(html|css|js|json|mjs|svg|md|txt)$/;
const NET = /https?:\/\//i;

function walk(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const e of readdirSync(rel === '' ? root : join(root, rel), { withFileTypes: true })) {
      const p = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) { if (p.split('/').some((s) => s.startsWith('.'))) return fail('dashboard_files', `dashboard/${p} is a dot-directory`); stack.push(p); }
      else if (e.isFile()) out.push({ path: p, size: statSync(join(root, p)).size });
      else return fail('dashboard_files', `dashboard/${p} is neither a file nor a directory`);
    }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

// 1. dashboard_files
const dash = join(OUT, 'dashboard');
const files = walk(dash);
if (!Array.isArray(files)) {
  // walk already pushed a failure
} else {
  const names = files.map((f) => f.path);
  const bad = names.find((n) => !n.split('/').every((s) => PLAIN.test(s)));
  if (bad) fail('dashboard_files', `dashboard/${bad} has a name the dossier refuses`);
  if (!names.includes('index.html')) fail('dashboard_files', 'no index.html');
  if (!names.some((n) => n.endsWith('.css'))) fail('dashboard_files', 'no .css file');
  if (!names.some((n) => n.endsWith('.js'))) fail('dashboard_files', 'no .js file');
  if (files.length > 400) fail('dashboard_files', `${files.length} files`);
  if (files.reduce((n, f) => n + f.size, 0) > 4_194_304) fail('dashboard_files', 'over 4 MiB');
  for (const f of files) {
    const text = readFileSync(join(dash, f.path), 'utf8');
    if (f.path.endsWith('.css') && NET.test(text)) fail('dashboard_files', `dashboard/${f.path} names a network address`);
    if (f.path.endsWith('.html')) {
      for (const m of text.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
        for (const a of m[2].matchAll(/([a-z-]+)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
          const v = a[3] ?? a[4] ?? '';
          if (NET.test(v)) fail('dashboard_files', `dashboard/${f.path}: <${m[1]} ${a[1]}> names a network address`);
        }
      }
      for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) if (NET.test(m[1])) fail('dashboard_files', `dashboard/${f.path}: a style body names a network address`);
      for (const m of text.matchAll(/<script[^>]*type=["']module["'][^>]*>/gi)) pass('dashboard_files', 'module script present (checked below)');
      if (NetImport(text)) fail('dashboard_files', `dashboard/${f.path}: a script import names a network address`);
    }
    if (f.path.endsWith('.js') && NetImport(text)) fail('dashboard_files', `dashboard/${f.path}: an import specifier names a network address`);
  }
  if (!rows.some((r) => r.check === 'dashboard_files')) pass('dashboard_files', `${files.length} files, ${files.reduce((n, f) => n + f.size, 0)} bytes, no network address`);
}
function NetImport(text) {
  const re = /(?:import\s*(?:[^'"]*from\s*)?|export\s*[^'"]*from\s*|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g;
  for (const m of text.matchAll(re)) if (NET.test(m[1])) return true;
  return false;
}

// 2. board_file
const boardRaw = readFileSync(join(OUT, 'board.json'), 'utf8');
let board;
try { board = JSON.parse(boardRaw); } catch { fail('board_file', 'board.json is not JSON'); }
if (board) {
  const list = Array.isArray(board) ? board : board.rows;
  if (!Array.isArray(list)) fail('board_file', 'no rows array');
  else {
    if (list.length < 100 || list.length > 4000) fail('board_file', `${list.length} rows`);
    const seen = new Set();
    for (const [i, r] of list.entries()) {
      if (typeof r.slug !== 'string' || !slugs.has(r.slug)) { fail('board_file', `row ${i} slug ${r.slug} is not in the snapshot`); break; }
      if (seen.has(r.slug)) { fail('board_file', `row ${i} repeats ${r.slug}`); break; }
      seen.add(r.slug);
      if (typeof r.name !== 'string' || !r.name.trim()) { fail('board_file', `row ${i} has no name`); break; }
      if (!Number.isInteger(r.rank) || r.rank <= 0) { fail('board_file', `row ${i} rank ${r.rank}`); break; }
      if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) { fail('board_file', `row ${i} implied ${r.implied_value_usd}`); break; }
      if (!Array.isArray(r.farm_steps)) { fail('board_file', `row ${i} has no farm_steps`); break; }
    }
    if (!rows.some((r) => r.check === 'board_file' && !r.ok)) pass('board_file', `${list.length} rows, every slug in the snapshot`);

    // 3. sorted_by_value
    const ranks = list.map((r) => r.rank).sort((a, b) => a - b);
    let good = ranks.length > 0;
    for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) good = false;
    for (let i = 1; i < list.length; i++) if (list[i].implied_value_usd > list[i - 1].implied_value_usd) good = false;
    const allSame = list.length >= 2 && list[0].implied_value_usd === list[list.length - 1].implied_value_usd;
    if (!good || allSame) fail('sorted_by_value', 'ranks or order wrong');
    else pass('sorted_by_value', `ranks 1..${list.length}, implied value never rises`);

    // 4. coverage
    const have = new Set(list.map((r) => r.slug));
    const missing = [...watch].filter((s) => !have.has(s));
    if (missing.length) fail('coverage', `${missing.length} watchlist slugs missing: ${missing.slice(0, 5)}`);
    else pass('coverage', `all ${watch.size} watchlist slugs on the board`);

    // 5. farm_steps
    let stepErr = null;
    for (const r of list) {
      if (r.farm_steps.length < 3 || r.farm_steps.length > 12) { stepErr = `${r.slug}: ${r.farm_steps.length} steps`; break; }
      for (const s of r.farm_steps) {
        if (typeof s !== 'string' || s.trim().length < 20 || s.trim().length > 600) { stepErr = `${r.slug}: a step of ${typeof s === 'string' ? s.trim().length : typeof s} characters`; break; }
      }
      if (stepErr) break;
    }
    if (stepErr) fail('farm_steps', stepErr);
    else pass('farm_steps', 'every row has 3-12 steps of 20-600 characters');
  }
}

// 6. screenshots
const shotsDir = join(OUT, 'screenshots');
const shots = readdirSync(shotsDir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name).sort();
if (shots.length < 3 || shots.length > 4) fail('screenshots', `${shots.length} images`);
else {
  let ok = true;
  for (const name of shots) {
    const p = join(shotsDir, name);
    const size = statSync(p).size;
    const b = readFileSync(p);
    const png = b[0] === 0x89 && b[1] === 0x50;
    const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (!png && !jpg) { fail('screenshots', `${name} is not PNG or JPEG`); ok = false; break; }
    if (size > 524_288) { fail('screenshots', `${name} is ${size} bytes`); ok = false; break; }
    // dimensions from the file header
    let w = 0, h = 0;
    if (png) { w = b.readUInt32BE(16); h = b.readUInt32BE(20); }
    else {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; }
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
    const long = Math.max(w, h), short = Math.min(w, h);
    if (long > 1440 || short < 800) { fail('screenshots', `${name} is ${w}x${h}`); ok = false; break; }
  }
  if (ok) pass('screenshots', `${shots.length} images, ${shots.join(', ')}, within the size and dimension caps`);
}

// 7. dossier_matches
try {
  const want = buildDossier(OUT, { text_max_bytes: 65_536 });
  const have = readFileSync(join(OUT, 'dossier.json'));
  const same = Buffer.compare(Buffer.from(want), have) === 0;
  if (!same) fail('dossier_matches', 'dossier.json is not what buildDossier writes');
  else if (have.length > 1_572_864) fail('dossier_matches', `dossier is ${have.length} bytes`);
  else pass('dossier_matches', `${have.length} bytes, byte-identical to buildDossier`);
} catch (err) {
  fail('dossier_matches', String(err && err.message));
}

for (const r of rows) console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.check.padEnd(18)} ${r.detail}`);
const failed = rows.filter((r) => !r.ok);
console.log(failed.length === 0 ? '\nvalid: every gate check passes' : `\n${failed.length} gate check(s) fail`);
process.exit(failed.length === 0 ? 0 : 1);
