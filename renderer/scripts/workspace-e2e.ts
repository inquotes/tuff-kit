/**
 * End-to-end check of the Workspace plumbing in the real app: drives a hidden window (through
 * `pnpm ui-shot`) against a throwaway Workspace and the preload API, as a UI would.
 *
 *   pnpm e2e:workspace [--dir <empty or new folder>] [--no-build]
 *
 * It chooses the Workspace through the (scripted) folder dialog, sets it up, reads it, saves a
 * Palette, creates a Build with a reference picture, drops Versions in from another process
 * (one of them written slowly, to show the half-written file is held back), writes Feedback,
 * gets the prompt line and opens the new Version in the Viewer; then checks the files on disk.
 * Exits 0 when all of it held. Set TUFFKIT_OUT to build the app somewhere of its own.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const SAMPLE = join(root, 'samples', 'mossfarm', 'mossfarm.litematic');

function die(message: string): never {
  process.stderr.write(`e2e:workspace: ${message}\n`);
  process.exit(1);
}

const args = process.argv.slice(2);

// Helper mode, run by the app's harness as another process: write a file in two halves.
if (args[0] === '--write-slowly') {
  const [, from, to, pause] = args;
  const bytes = readFileSync(from!);
  const half = Math.floor(bytes.length / 2);
  const file = await open(to!, 'wx');
  await file.write(bytes.subarray(0, half));
  await file.sync();
  await new Promise((r) => setTimeout(r, Number(pause)));
  await file.write(bytes.subarray(half));
  await file.close();
  process.exit(0);
}

const dirArg = args.indexOf('--dir');
const base = dirArg >= 0 ? resolve(args[dirArg + 1] ?? die('--dir needs a folder')) : mkdtempSync(join(tmpdir(), 'tuff-kit-e2e-'));
if (existsSync(base) && readdirSync(base).length > 0) die(`${base} is not empty; give a new or empty folder`);
const ws = join(base, 'ws');
const pics = join(base, 'pics');
mkdirSync(ws, { recursive: true });
mkdirSync(pics, { recursive: true });
writeFileSync(join(pics, 'Front View.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
const cottage = join(ws, 'builds', 'cottage');
const self = join(root, 'scripts', 'workspace-e2e.ts');

/** A step that runs `body` (an async function body) in the window and fails the run if it throws. */
const run = (body: string) => ({ eval: `(async () => { const t = window.tuffkit, check = window.__check; ${body} })()` });
const writeVersion = (n: number, pauseMs: number) => ['node', self, '--write-slowly', SAMPLE, join(cottage, `cottage_v00${n}.litematic`), String(pauseMs)];

const steps = [
  {
    eval: `(() => {
      window.__check = (ok, what) => { if (!ok) throw new Error('check failed: ' + what); };
      window.__events = [];
      window.tuffkit.onWorkspaceChange((c) => window.__events.push(...c.events));
      window.tuffkit.onOpenSchematic((s) => { window.__opened = s; });
      return 'listening';
    })()`,
  },
  run(`const s = await t.getWorkspace(); check(s.state === 'unset', 'starts unset: ' + JSON.stringify(s)); return s;`),
  { dialog: ws },
  run(`const s = await t.chooseWorkspace(); check(s.state === 'not-a-workspace' && s.empty, 'empty folder: ' + JSON.stringify(s)); return s;`),
  run(`const r = await t.setUpWorkspace(); check(r.ok && r.status.state === 'ready', 'set up: ' + JSON.stringify(r)); return r;`),
  { waitFor: `window.__events.some((e) => e.type === 'status' && e.status.state === 'ready')`, timeout: 5000 },
  run(`const r = await t.readWorkspace(); check(r.ok && r.workspace.builds.length === 0 && r.workspace.palettes.length === 0, 'empty Workspace'); return r;`),
  { click: '[data-area="palettes"]' },
  { waitIdle: true },
  run(`
    const presets = document.querySelectorAll('.pal-list [data-palette^="builtin:"]');
    check(presets.length >= 5, 'built-ins in an empty Workspace');
    for (const item of presets) {
      check(!item.querySelector('.unknown'), 'known Families in ' + item.dataset.palette);
    }
    return Array.from(presets, (item) => item.dataset.palette);`),
  run(`
    const p = { name: 'tudor-cottage', families: ['spruce', 'cobblestone', 'white_concrete'], strict: false };
    const a = await t.savePalette(p, false); check(a.ok, 'palette saved: ' + JSON.stringify(a));
    const b = await t.savePalette(p, false); check(!b.ok && b.reason === 'exists', 'no silent overwrite');
    const c = await t.savePalette({ ...p, name: 'Tudor Cottage' }, false); check(!c.ok && c.reason === 'invalid', 'name rules');
    return [a.ok, b.reason, c.reason];`),
  { click: '[data-area="builds"]' },
  { waitIdle: true },
  { click: '[data-key="new-build"]' },
  run(`
    const field = key => document.querySelector('[data-key="f-' + key + '"]');
    const set = (key, value) => {
      const el = field(key);
      el.value = value;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
    };
    check(field('palette').value === 'tudor-cottage' && !field('simulate').checkVisibility(), 'architectural defaults');
    set('name', 'coop');
    set('build-type', 'technical');
    check(field('palette').value === '' && !field('style').checkVisibility(), 'functional Build without decoration');
    check(['simulate', 'production', 'containment'].every(k => field(k).checked && field(k).checkVisibility()), 'technical defaults');
    field('containment').click();
    set('target', '200 eggs per hour');
    set('conditions', 'No players');
    field('production').click();
    field('submit').click();
    check(document.querySelector('.brief-form').innerText.includes('at least one measurement'), 'simulation needs a measurement');
    field('simulate').click();
    check(!field('target').checkVisibility() && !field('conditions').checkVisibility(), 'hide simulation goals');
    field('simulate').click();
    field('production').click();
    check(field('target').value === '200 eggs per hour' && field('conditions').value === 'No players', 'keep goals after toggling');`),
  { click: '[data-key="f-submit"]' },
  { waitFor: `document.querySelector('.brief-card')?.innerText.includes('200 eggs per hour')` },
  run(`check(!document.querySelector('.bdetail').innerText.includes('is missing'), 'no missing Palette warning');`),
  { click: '[data-key="edit-brief"]' },
  run(`
    const field = key => document.querySelector('[data-key="f-' + key + '"]');
    check(!field('containment').checked && field('conditions').value === 'No players', 'reopened validation');
    field('build-type').value = 'both';
    field('build-type').dispatchEvent(new Event('change'));
    field('submit').click();
    check(field('style').checkVisibility() && document.querySelector('.brief-form .field-error:not(:empty)')?.innerText.includes('Choose a Palette'), 'Both requires a Palette');
    field('palette').value = 'tudor-cottage';
    field('palette').dispatchEvent(new Event('change'));`),
  { click: '[data-key="f-submit"]' },
  { waitFor: `document.querySelector('.brief-card')?.innerText.includes('Both')` },
  { dialog: join(pics, 'Front View.png') },
  run(`
    const picked = await t.chooseReferencePictures(); check(picked.length === 1, 'picked');
    const r = await t.createBuild({ name: 'cottage', palette: 'tudor-cottage', size: { width: 7, height: 9, depth: 7 }, style: 'tudor cottage', body: 'A small cottage.\\n', references: [], addPictures: picked });
    check(r.ok && r.brief.references[0] === 'refs/Front-View.png', 'build created: ' + JSON.stringify(r));
    const pic = await t.readReference('cottage', 'refs/Front-View.png'); check(pic.ok && pic.type === 'image/png', 'reference readable');
    const again = await t.createBuild({ name: 'cottage', palette: 'tudor-cottage', size: { width: 7, height: 9, depth: 7 }, style: '', body: '', references: [] });
    check(!again.ok && again.reason === 'exists', 'name taken');
    const p = await t.getPrompt('cottage'); check(p.ok && p.kind === 'start', 'start prompt');
    return p.line;`),
  run(`
    const f = await t.listFamilies(); check(f.ok, 'families: ' + (f.message ?? ''));
    const spruce = f.families.find((x) => x.id === 'spruce'); check(spruce && spruce.members.length > 5, 'spruce members');
    return { families: f.families.length, members: f.families.reduce((n, x) => n + x.members.length, 0), bytes: JSON.stringify(f).length, spruce: spruce.members.slice(0, 2) };`),
  // A Run elsewhere hands back v001 (written at once) and a malformed Brief turns up in another Build.
  { exec: writeVersion(1, 0) },
  { exec: ['node', '-e', `const fs=require('fs');fs.mkdirSync(${JSON.stringify(join(ws, 'builds', 'hut'))});fs.writeFileSync(${JSON.stringify(join(ws, 'builds', 'hut', 'brief.md'))}, '---\\nname: hut\\nsize: [9\\n---\\n')`] },
  { waitFor: `window.__events.some((e) => e.type === 'version-added' && e.version.id === 'cottage_v001')`, timeout: 10000 },
  run(`
    const r = await t.readWorkspace(); check(r.ok, 'read');
    const hut = r.workspace.builds.find((b) => b.name === 'hut'); check(hut && hut.brief === undefined && /invalid YAML/.test(hut.briefProblem), 'malformed Brief is a problem: ' + JSON.stringify(hut));
    check(r.workspace.problems.some((p) => p.build === 'hut'), 'listed in problems');
    const w = await t.writeFeedback('cottage', 1, 'Roof too flat.\\n'); check(w.ok, 'feedback written: ' + JSON.stringify(w));
    const back = await t.readFeedback('cottage', 1); check(back.ok && back.text === 'Roof too flat.\\n', 'feedback read back');
    const p = await t.copyPrompt('cottage'); check(p.ok && p.kind === 'revise', 'revise prompt');
    const fresh = await t.getPrompt('cottage', 'fresh'); check(fresh.ok && fresh.kind === 'fresh', 'fresh prompt');
    return [p.line, fresh.line];`),
  { waitFor: `window.__events.some((e) => e.type === 'feedback' && e.number === 1 && e.byApp)`, timeout: 5000 },
  // v002 is written in two halves 2.5 s apart: it must show as writing, not as a Version, until it is whole.
  run(`window.__events.length = 0; return 'cleared';`),
  { exec: writeVersion(2, 2500), background: true },
  { waitFor: `window.__events.some((e) => e.type === 'version-writing' && e.number === 2)`, timeout: 5000 },
  { wait: 800 },
  run(`
    check(!window.__events.some((e) => e.type === 'version-added'), 'no Version while half-written');
    const r = await t.readWorkspace(); const c = r.workspace.builds.find((b) => b.name === 'cottage');
    check(c.versions.map((v) => v.number).join() === '1' && c.writing.join() === '2', 'listed as writing: ' + JSON.stringify(c));
    const o = await t.openVersion('cottage', 2); check(!o.ok, 'cannot open a half-written Version');
    return { versions: c.versions.map((v) => v.id), writing: c.writing };`),
  { waitFor: `window.__events.some((e) => e.type === 'version-added' && e.version.id === 'cottage_v002')`, timeout: 10000 },
  run(`
    const added = window.__events.find((e) => e.type === 'version-added');
    const o = await t.openVersion(added.build, added.version.number); check(o.ok, 'opened: ' + JSON.stringify(o));
    return { events: window.__events.map((e) => e.type + (e.number ?? e.version?.number ?? '')), added };`),
  { waitFor: `window.__opened && window.__opened.ok && window.__opened.version && window.__opened.version.number === 2`, timeout: 10000 },
  { waitIdle: true },
];

writeFileSync(join(base, 'steps.json'), JSON.stringify(steps, null, 2));
process.stdout.write(`Workspace: ${ws}\n`);

const shot = spawnSync(
  process.execPath,
  [join(root, 'scripts', 'ui-shot.ts'), '--out', join(base, 'window.png'), '--steps', join(base, 'steps.json'), '--timeout', '180', ...(args.includes('--no-build') ? ['--no-build'] : [])],
  { cwd: root, stdio: 'inherit', env: process.env },
);
if (shot.status !== 0) die(`the app run failed (exit ${shot.status})`);

// What the app wrote, read straight from disk.
const expectFile = (file: string, text: string) => {
  const got = readFileSync(file, 'utf8');
  if (got !== text) die(`${file} holds ${JSON.stringify(got)}, expected ${JSON.stringify(text)}`);
};
expectFile(join(ws, 'palettes', 'tudor-cottage.yaml'), 'name: tudor-cottage\nversion: "26.3"\nfamilies: [spruce, cobblestone, white_concrete]\nstrict: false\n');
expectFile(join(cottage, 'brief.md'), '---\nname: cottage\npalette: tudor-cottage\nsize: 7x9x7\nstyle: tudor cottage\nreferences: [refs/Front-View.png]\n---\nA small cottage.\n');
expectFile(join(cottage, 'cottage_v001.feedback.md'), 'Roof too flat.\n');
if (!existsSync(join(cottage, 'refs', 'Front-View.png'))) die('refs/Front-View.png is missing');
if (!readFileSync(join(cottage, 'cottage_v002.litematic')).equals(readFileSync(SAMPLE))) die('v002 is not the whole sample');
process.stdout.write(`e2e:workspace passed (${base})\n`);
