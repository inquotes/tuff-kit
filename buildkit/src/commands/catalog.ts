/**
 * `tuff-kit catalog`: makes sure the block catalog is built, and looks up Families, blocks and the
 * Families of a Palette, sorted dark to light, which is what choosing blocks needs.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Catalog, CatalogBlock, CatalogFamily, Shape } from '../../../renderer/src/core/catalog/index.ts';
import { SHAPES } from '../../../renderer/src/core/catalog/index.ts';
import { builtInPalette, LAYOUT, parsePalette, type Palette } from '../../../renderer/src/core/workspace/index.ts';
import { TARGET_VERSION } from '../../../renderer/src/core/targetVersion.ts';
import { loadCatalog } from '../../../renderer/src/node/catalog/index.ts';
import { readBrief } from '../../../renderer/src/node/workspace/index.ts';
import { allowedValues, formatBlock, suggestNames } from '../blocks.ts';
import type { Command, CommandIo } from '../command.ts';
import { UsageError } from '../command.ts';

const USAGE = `usage: tuff-kit catalog [<family-or-block>…] [--palette <name|file.yaml>] [--build <dir>]
                       [--rebuild] [--client-jar <path>]

Makes sure the block catalog for ${TARGET_VERSION} is built (~/.cache/tuff-kit/${TARGET_VERSION}/blocks.json)
and prints where it is. Then:

  <family>            a Family: its blocks, darkest first, and its shaped blocks
  <block>             a block: Family, shape, colour, value and properties
  --palette <p>       every Family of a Palette, darkest first, with its blocks. Give a
                      built-in ID (builtin:mosswood), a .yaml file or a Palette name
                      from the current Workspace
  --build <dir>       the same, for the Palette a Build's Brief names, if any
  --rebuild           build the catalog even when the cached one is current
  --client-jar <p>    a Minecraft client jar other than the one found by itself

Value is CIELAB L*: 0 black, 100 white. Busy is how noisy the texture is: 0 flat, 1 very busy.`;

export const catalogCommand: Command = {
  name: 'catalog',
  summary: 'Look up Families and blocks, or list a Palette darkest first',
  usage: USAGE,
  async run(args: readonly string[], io: CommandIo): Promise<number> {
    let parsed;
    try {
      parsed = parseArgs({
        args: [...args],
        allowPositionals: true,
        strict: true,
        options: {
          palette: { type: 'string' },
          build: { type: 'string' },
          rebuild: { type: 'boolean' },
          'client-jar': { type: 'string' },
        },
      });
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
    const { values, positionals } = parsed;
    const clientJar = values['client-jar'] === undefined ? undefined : resolve(io.cwd, values['client-jar']);
    const loaded = await loadCatalog({ version: TARGET_VERSION, ...(clientJar === undefined ? {} : { clientJar }), rebuild: values.rebuild === true });
    const { catalog } = loaded;
    const quietHeader = positionals.length > 0 || values.palette !== undefined || values.build !== undefined;
    const header = `Block catalog ${catalog.version}: ${loaded.path} (${loaded.built ? 'built now' : 'up to date'}; ${Object.keys(catalog.families).length} Families, ${Object.keys(catalog.blocks).length} blocks)\n`;
    if (!quietHeader) {
      io.stdout(header);
      return 0;
    }

    let failed = false;
    const sections: string[] = [];
    let palette: Palette | undefined;
    if (values.build !== undefined) {
      const brief = await readBrief(resolve(io.cwd, values.build));
      if (brief.palette) palette = await readPaletteFrom(brief.palette, resolve(io.cwd, values.build));
      else sections.push('No Palette selected. Use catalog <family-or-block> to look up functional blocks.\n');
    } else if (values.palette !== undefined) {
      palette = await readPaletteFrom(values.palette, io.cwd);
    }
    if (palette !== undefined) sections.push(describePalette(catalog, palette));

    for (const name of positionals) {
      const id = name.includes(':') ? name : `minecraft:${name}`;
      const family = catalog.families[name.replace(/^minecraft:/, '')];
      const block = catalog.blocks[id];
      if (family !== undefined) sections.push(describeFamily(catalog, family));
      if (block !== undefined && !(family !== undefined && family.members.length > 1 && family.representative === id)) sections.push(describeBlock(catalog, block));
      if (family === undefined && block === undefined) {
        const near = suggestNames(catalog, id);
        sections.push(`"${name}" is neither a Family nor a block in ${catalog.version}.${near.length > 0 ? ` Did you mean ${near.join(', ')}?` : ''}\n`);
        failed = true;
      }
    }
    io.stdout(sections.join('\n'));
    return failed ? 1 : 0;
  },
};

/** A built-in ID, file path or Palette name in the Workspace around `from`. */
async function readPaletteFrom(spec: string, from: string): Promise<Palette> {
  const preset = builtInPalette(spec);
  if (preset) return preset;
  let file: string | undefined;
  if (spec.endsWith('.yaml') || spec.includes('/')) file = resolve(from, spec);
  else {
    for (let dir = resolve(from); ; dir = dirname(dir)) {
      const candidate = join(dir, LAYOUT.palettes, `${spec}.yaml`);
      if (existsSync(candidate)) {
        file = candidate;
        break;
      }
      if (dirname(dir) === dir) break;
    }
  }
  if (file === undefined || !existsSync(file)) throw new Error(`No Palette "${spec}": give a .yaml file, or run inside a Workspace whose palettes/ holds ${spec}.yaml`);
  return parsePalette(await readFile(file, 'utf8'), file);
}

const fixed = (n: number): string => n.toFixed(1).padStart(5);

function blockLine(b: CatalogBlock): string {
  return `    ${fixed(b.value)}  ${b.color}  busy ${b.busy.toFixed(2)}  ${formatBlock(b.id).padEnd(32)} ${b.shape}`;
}

/** A Family: full and pillar blocks darkest first, then one line per other shape. */
export function describeFamily(catalog: Catalog, family: CatalogFamily, note = ''): string {
  const lines = [
    `${family.id} (${family.name})${note}: value ${family.value} (${family.valueRange[0]}–${family.valueRange[1]}), colour ${family.color}, hue ${Math.round(family.hue)}, chroma ${family.chroma}`,
  ];
  const solid = family.members
    .map((id) => catalog.blocks[id]!)
    .filter((b) => b.shape === 'full' || b.shape === 'pillar' || !family.members.some((m) => catalog.blocks[m]?.shape === 'full' || catalog.blocks[m]?.shape === 'pillar'))
    .sort((a, b) => a.value - b.value || a.id.localeCompare(b.id));
  lines.push(...solid.map(blockLine));
  const shaped: string[] = [];
  for (const shape of SHAPES as readonly Shape[]) {
    if (shape === 'full' || shape === 'pillar') continue;
    const members = family.shapes[shape];
    if (members === undefined || solid.some((b) => b.shape === shape)) continue;
    shaped.push(`${shape}: ${members.map((m) => formatBlock(m)).join(', ')}`);
  }
  if (shaped.length > 0) lines.push(`    shaped: ${shaped.join(' · ')}`);
  return `${lines.join('\n')}\n`;
}

export function describeBlock(catalog: Catalog, block: CatalogBlock): string {
  const family = catalog.families[block.family];
  const allowed = allowedValues(block);
  const props = Object.entries(allowed).map(([k, v]) => `${k} (${v.join('|')})`);
  const lines = [
    `${formatBlock(block.id)} (${block.name}): Family ${block.family}${family === undefined ? '' : ` (${family.name})`}, shape ${block.shape}${block.base === undefined ? '' : `, cut from ${formatBlock(block.base)}`}`,
    `    value ${block.value}, colour ${block.color}, hue ${Math.round(block.hue)}, chroma ${block.chroma}, busy ${block.busy.toFixed(2)}`,
    `    properties: ${props.length === 0 ? 'none' : props.join(', ')}`,
  ];
  if (block.variants !== undefined) lines.push(`    shapes: ${Object.entries(block.variants).map(([s, id]) => `${s} ${formatBlock(id)}`).join(', ')}`);
  return `${lines.join('\n')}\n`;
}

/** Every Family of a Palette, darkest first. */
export function describePalette(catalog: Catalog, palette: Palette): string {
  const families = palette.families.map((id) => catalog.families[id]);
  const unknown = palette.families.filter((id) => catalog.families[id] === undefined);
  const known = families.filter((f): f is CatalogFamily => f !== undefined).sort((a, b) => a.value - b.value || a.id.localeCompare(b.id));
  const head = `Palette ${palette.name} (strict: ${palette.strict}): ${known.length} Families, darkest first. Columns: value (L*, 0 black to 100 white), colour, busy, block, shape.\n`;
  const missing = unknown.length > 0 ? `Not Families in ${catalog.version}: ${unknown.join(', ')}\n` : '';
  return head + missing + known.map((f) => describeFamily(catalog, f)).join('');
}
