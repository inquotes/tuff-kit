import { validateMaterialOptions, type MaterialOptions } from './options.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openZip } from '../../../core/assets/zip.ts';
import { readText } from '../../../core/assets/files.ts';
import { parseVersionJson } from '../../gamefiles/version.ts';
import type { ReleaseSource } from '../source.ts';
import { directory, hash } from '../files.ts';
import { survival } from './survival.ts';
import { resolveRecipes, suggestRecipes, type Item } from './recipes.ts';
import { prepareDisplays } from './display.ts';

export { rawIngredients, type Item } from './recipes.ts';
export { validateMaterialOptions, type MaterialOptions } from './options.ts';

type MaterialSource = Pick<ReleaseSource, 'dir' | 'volume' | 'jar' | 'java' | 'dataVersion' | 'sha256'> &
  { draft: Pick<ReleaseSource['draft'], 'clientHash'> };

async function verifiedAssets(source: MaterialSource) {
  const bytes = await readFile(source.jar);
  const assets = openZip(bytes, source.jar);
  const client = parseVersionJson(readText(assets, 'version.json') ?? '', source.jar);
  const clientHash = hash(bytes);
  if (clientHash !== source.draft.clientHash || client.id !== source.java || client.dataVersion !== source.dataVersion)
    throw Error('Material client differs from the pinned Target version. Recheck the draft.');
  return {assets, clientHash, client};
}

export async function suggestMaterials(source: MaterialSource, prior: MaterialOptions = {}) {
  validateMaterialOptions(prior);
  const {assets} = await verifiedAssets(source);
  const known = (id:string) => assets.has('assets/minecraft/items/' + id + '.json') || !!prior.display?.[id]?.icon;
  const counts = survival(source.volume,known,prior);
  return {...prior,...suggestRecipes(assets,counts.quantities,known,prior)};
}

export async function prepareMaterials(source: MaterialSource, options: MaterialOptions = {}, approved?: Record<string,Item>) {
  const {assets, clientHash, client} = await verifiedAssets(source);
  const errors: string[] = [];
  try { validateMaterialOptions(options); }
  catch (e) {
    // Retain the malformed JSON for correction in the editor and block approval.
    errors.push((e as Error).message);
    options = {};
  }
  if ((options.setup?.length || Object.keys(options.placements ?? {}).length) && options.sha256 !== source.sha256)
    errors.push('Review placement and setup decisions. Set materials.sha256 to ' + source.sha256);
  function known(id: string) {
    const override = options.display?.[id];
    return assets.has('assets/minecraft/items/' + id + '.json') ||
      Boolean(override?.icon && override.name && override.stack && override.reason?.trim());
  }
  const counts = survival(source.volume, known, options);
  const { items, sources, raw, recipeChoices, automaticBases, errors: recipeErrors } =
    resolveRecipes(assets, counts.quantities, options, known, approved);
  const root = await directory(join(source.dir, 'release'));
  const displays = await prepareDisplays(assets, clientHash, await directory(join(root, 'icons')), items, raw, options);
  errors.push(...counts.errors, ...recipeErrors, ...displays.errors);
  return {
    items, raw, files: displays.files, errors, warnings: counts.warnings,
    report: { counts, recipes: sources, recipeChoices, automaticBases,
      displays: displays.report, client: client.id, clientHash },
  };
}
