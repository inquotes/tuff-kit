import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson } from '../../../core/assets/files.ts';
import { decodePng } from '../../../core/atlas/png.ts';
import type { AssetSource } from '../../../core/types.ts';
import { hash } from '../files.ts';
import type { Item } from './recipes.ts';
import type { Counts } from './survival.ts';
import { iconRenderer } from './icons.ts';

// All item IDs in these exact clients were checked against Item.getDefaultMaxStackSize()
// after binding the vanilla registry components. See docs/release-materials.md.
const checkedClients = new Set([
  '4508d006323f24fa02876310c192d739af56516eb259000ac50f0909a68c9a2d', // 26.3
  '14299f656b8cd21c26192296a43617c345479f7223e7e58b5383c90e3c459bb3', // 26.4
]);

const smallStacks = new Set([
  'bucket', 'snowball', 'egg', 'blue_egg', 'brown_egg', 'straw_bed', 'ender_pearl',
  'written_book', 'armor_stand', 'honey_bottle', 'ice_ball',
]);
const singles = new Set([
  'shulker_box', 'saddle', 'minecart', 'carrot_on_a_stick', 'warped_fungus_on_a_stick',
  'elytra', 'flint_and_steel', 'bow', 'bundle', 'fishing_rod', 'spyglass', 'cake', 'shears',
  'potion', 'writable_book', 'mace', 'enchanted_book', 'beetroot_soup', 'shield', 'totem_of_undying',
  'knowledge_book', 'debug_stick', 'trident', 'crossbow', 'goat_horn', 'brush',
]);

/** Only call for an ID with a definition in the checked archive. */
export function stackLimit(clientHash: string, id: string): number | undefined {
  if (!checkedClients.has(clientHash)) return;
  if (smallStacks.has(id) || /_(sign|banner|cushion)$/.test(id)) return 16;
  if (singles.has(id) || id.startsWith('music_disc_') ||
      /_(shulker_box|harness|minecart|boat|raft|helmet|armor|sword|shovel|pickaxe|axe|hoe|stew|chestplate|leggings|boots|bucket|bundle|bed|potion|spear|banner_pattern)$/.test(id)) return 1;
  return 64;
}

export function stackSummary(units: number, limit: number) {
  return { units, stacks: Math.floor(units / limit), remainder: units % limit, slots: Math.ceil(units / limit) };
}

export interface DisplayOptions {
  display?: Record<string, { name?: string; stack?: number; icon?: string; reason: string }>;
}

async function iconBytes(root: string, replacement: string | undefined, render: () => Promise<Uint8Array>) {
  let path: string;
  if (replacement !== undefined) {
    if (!/^[a-z0-9][a-z0-9_-]*\.png$/.test(replacement)) throw Error('Choose a flat PNG name in release/icons');
    path = join(root, replacement);
  } else {
    const pixels = await render();
    path = join(root, hash(pixels) + '.png');
    try { await writeFile(path, pixels, { flag:'wx' }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  }
  if (!(await lstat(path)).isFile()) throw Error('Expected a regular icon file');
  const bytes = await readFile(path);
  const sha256 = hash(bytes);
  if (!replacement && path !== join(root, sha256 + '.png')) throw Error('Generated icon changed. Move it aside and recheck.');
  if (!decodePng(bytes).pixels.some((n, index) => index % 4 === 3 && n)) throw Error('Empty icon');
  return { path, sha256, bytes: bytes.length };
}

export async function prepareDisplays(assets: AssetSource, clientHash: string, root: string,
  items: Record<string, Item>, raw: Counts, options: DisplayOptions) {
  const language = readJson(assets, 'assets/minecraft/lang/en_us.json') as Record<string,string> | undefined;
  const render = iconRenderer(assets);
  const files: Record<string, string> = {};
  const report: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const [id, item] of Object.entries(items)) {
    if (item.quantity === undefined && item.recipe !== null) continue;
    try {
      const edit = options.display?.[id];
      if (edit && !edit.reason?.trim()) throw Error('Give a source for the display correction');
      const name = edit?.name ?? language?.['item.minecraft.' + id] ?? language?.['block.minecraft.' + id];
      if (!name?.trim()) throw Error('Missing display name');
      const stack = edit?.stack ?? stackLimit(clientHash, id);
      if (!stack || !Number.isSafeInteger(stack) || stack <= 0) throw Error('Supply a verified stack limit and source');
      const { path, bytes, sha256 } = await iconBytes(root, edit?.icon, () => render(id));
      const file = 'item-' + id + '.png';
      item.display = { name, stack, icon: { file, bytes, sha256 } };
      files[file] = path;
      report[id] = {
        stackSource: edit?.stack ? edit.reason : 'Vanilla Item.getDefaultMaxStackSize',
        edit, finished: item.quantity && stackSummary(item.quantity, stack),
        raw: raw[id] && stackSummary(raw[id]!, stack),
      };
    } catch (e) {
      errors.push(id + ': ' + (e as Error).message + '. Check display.' + id);
    }
  }
  return { files, report, errors };
}
