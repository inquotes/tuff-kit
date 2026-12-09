/**
 * Builds (or reads) the block catalog for a Target version and reports on it.
 *
 *   pnpm catalog [--version 26.3] [--client-jar <path>] [--rebuild]
 *                [--list] [--why <block>…] [--sheet <dir>]
 *
 * Writes `blocks.json` into tuff-kit's cache folder (`~/.cache/tuff-kit/<version>/`) when it is
 * missing or stale, then prints a summary.
 *   --list          every Family with its shapes and members
 *   --why <block>   the names a block reduces through to reach its Family (repeatable)
 *   --sheet <dir>   writes <dir>/families.html: a contact sheet of Family swatches sorted by hue,
 *                   with each member's own colour, to check where the Family lines fell.
 *                   Put it outside the repo.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  explainFamily,
  familiesByHue,
  SHAPES,
  type Catalog,
  type CatalogFamily,
} from '../src/core/catalog/index.ts';
import { loadCatalog } from '../src/node/catalog/index.ts';

const DEFAULT_VERSION = '26.3';

const { values } = parseArgs({
  options: {
    version: { type: 'string', default: DEFAULT_VERSION },
    'client-jar': { type: 'string' },
    rebuild: { type: 'boolean', default: false },
    list: { type: 'boolean', default: false },
    why: { type: 'string', multiple: true },
    sheet: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log('usage: pnpm catalog [--version 26.3] [--client-jar <path>] [--rebuild] [--list] [--why <block>…] [--sheet <dir>]');
  process.exit(0);
}

let loaded;
try {
  loaded = await loadCatalog({ version: values.version, clientJar: values['client-jar'], rebuild: values.rebuild });
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const { catalog } = loaded;

const families = Object.values(catalog.families);
const blocks = Object.values(catalog.blocks);
const single = families.filter((f) => f.members.length === 1).length;
console.log(`Block catalog for ${catalog.version}: ${loaded.path}`);
console.log(`  ${loaded.built ? `built in ${Math.round(loaded.buildMs)} ms from` : 'up to date with'} ${loaded.jar.path}`);
console.log(`  ${blocks.length} blocks, ${families.length} Families (${single} of one block)`);
const shapeCounts = SHAPES.map((s) => [s, blocks.filter((b) => b.shape === s).length] as const).filter(([, n]) => n > 0);
console.log(`  shapes: ${shapeCounts.map(([s, n]) => `${s} ${n}`).join(', ')}`);

if (values.list) {
  console.log('');
  for (const family of families) console.log(listLine(family));
}

for (const block of values.why ?? []) {
  const id = block.includes(':') ? block : `minecraft:${block}`;
  if (catalog.blocks[id] === undefined) {
    console.log(`${block}: not a block in ${catalog.version}`);
    continue;
  }
  const why = explainFamily(catalog, id);
  console.log(`${[block, ...why.steps.slice(1)].join(' → ')} ⇒ ${why.family}${why.override ? ' (override)' : ''}`);
}

if (values.sheet !== undefined) {
  const dir = path.resolve(values.sheet);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'families.html');
  writeFileSync(file, contactSheet(catalog));
  console.log(`Contact sheet: ${file}`);
}

function listLine(family: CatalogFamily): string {
  const shapes = Object.keys(family.shapes).join(',');
  const members = family.members.map((m) => m.replace(/^minecraft:/, '')).join(' ');
  return `${family.id} "${family.name}" ${family.color} L${family.value} [${shapes}]: ${members}`;
}

function contactSheet(catalog: Catalog): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cards = familiesByHue(catalog).map((family) => {
    const chips = family.members
      .map((id) => {
        const b = catalog.blocks[id]!;
        const label = `${b.name} (${id.slice(10)}) ${b.shape} ${b.color} L${b.value} busy ${b.busy}`;
        return `<span class="chip" style="background:${b.color}" title="${esc(label)}"></span>`;
      })
      .join('');
    const members = family.members.map((id) => esc(id.slice(10))).join(', ');
    const ink = family.value > 55 ? '#111' : '#f4f4f4';
    return `<div class="card" data-hue="${family.hue}" data-value="${family.value}" data-name="${esc(family.id)}" data-count="${family.members.length}">
  <div class="swatch" style="background:${family.color};color:${ink}"><b>${esc(family.name)}</b><span>${esc(family.id)} · L${family.value}</span></div>
  <div class="chips">${chips}</div>
  <div class="members">${members}</div>
</div>`;
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Block Families ${esc(catalog.version)}</title>
<style>
  :root { color-scheme: light dark; --bg: #f3f3f1; --fg: #1c1c1c; --card: #fff; --muted: #666; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1b1b1d; --fg: #e8e8e8; --card: #26262a; --muted: #9a9a9a; } }
  body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg); font: 13px/1.4 system-ui, sans-serif; }
  header { display: flex; flex-wrap: wrap; gap: 12px; align-items: baseline; margin-bottom: 12px; }
  h1 { font-size: 18px; margin: 0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
  .card { background: var(--card); border-radius: 6px; overflow: hidden; box-shadow: 0 1px 2px #0003; }
  .swatch { height: 64px; padding: 8px; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; }
  .swatch span { font-size: 11px; opacity: .85; }
  .chips { display: flex; flex-wrap: wrap; gap: 2px; padding: 6px 8px 0; }
  .chip { width: 14px; height: 14px; border-radius: 2px; outline: 1px solid #0002; }
  .members { padding: 4px 8px 8px; color: var(--muted); font-size: 11px; word-break: break-word; }
  .single .members { display: none; }
  label { color: var(--muted); }
</style></head><body>
<header><h1>Block Families, ${esc(catalog.version)}</h1>
<span>${Object.keys(catalog.families).length} Families, ${Object.keys(catalog.blocks).length} blocks. Big swatch: the Family's representative block; chips: each member (hover for details).</span>
<label>Sort <select id="sort"><option value="hue">by hue (greys last)</option><option value="value">by value</option><option value="name">by id</option><option value="count">by size</option></select></label>
<label><input type="checkbox" id="multi"> hide Families of one</label></header>
<div class="grid" id="grid">
${cards.join('\n')}
</div>
<script>
  const grid = document.getElementById('grid');
  const original = [...grid.children];
  const by = {
    hue: () => original,
    value: () => [...original].sort((a, b) => a.dataset.value - b.dataset.value),
    name: () => [...original].sort((a, b) => a.dataset.name.localeCompare(b.dataset.name)),
    count: () => [...original].sort((a, b) => b.dataset.count - a.dataset.count),
  };
  document.getElementById('sort').addEventListener('change', (e) => grid.replaceChildren(...by[e.target.value]()));
  document.getElementById('multi').addEventListener('change', (e) => {
    for (const card of original) card.hidden = e.target.checked && card.dataset.count === '1';
  });
</script>
</body></html>
`;
}
