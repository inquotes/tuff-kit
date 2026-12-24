import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Environment } from '../../core/environment.ts';
import { suggestedLocation } from '../../core/location.ts';
import type { Photo } from '../../core/photo.ts';
import { parseLitematic } from '../../core/schematic/index.ts';
import { versionDisplayName } from '../../core/workspace/names.ts';
import { localClientCandidates } from '../gamefiles/index.ts';
import { readClientJarVersion } from '../gamefiles/version.ts';
import { readBrief } from '../workspace/index.ts';
import { readValidation } from '../validation.ts';
import { usageQuestion } from './playerGuide.ts';
import { readJson, validId } from './files.ts';
import { galleryState, readGallery, saveGallery, type GalleryState } from './gallery.ts';
import { explorePlans } from './explore.ts';
import { createIllustrations, type RenderPlan } from './illustrations.ts';
import { correct, inputs } from './review.ts';
import type { DefaultCredit, Writing } from './guidance.ts';
import { suggestMaterials } from './materials/index.ts';
import { openSource, pinSource, readDraft, type ReleaseSource } from './source.ts';

interface StartOptions { client?:string; selected?:string; switchFrom?:number }

export class ClientNeeded extends Error {
  readonly requirement:string;
  constructor(requirement:string, reason = 'Kit couldn’t find matching game files on this computer.') {
    super(reason + ' This Version needs ' + requirement + '.');
    this.requirement = requirement;
  }
}

export async function startDraft(file:string, number:number, {client,selected,switchFrom}:StartOptions = {}) {
  const dir = dirname(file);
  const prior = await readDraft(dir);
  if (prior?.number === number && !selected) {
    try { return await openSource(dir); }
    catch (error) {
      const game = await readClientJarVersion(prior.jar).catch(() => undefined);
      if (game?.dataVersion !== prior.dataVersion || game.id !== prior.schematic.java)
        throw new ClientNeeded('Minecraft Java ' + prior.schematic.java, 'Kit can’t use the game files saved with this draft.');
      throw error;
    }
  }
  if (prior && prior.number !== number && switchFrom !== prior.number) throw Error('The selected Version changed. Reopen Release.');
  const name = basename(dir);
  const id = prior?.id ?? (validId(name) ? name : 'build-' + name);
  const {dataVersion} = parseLitematic(await readFile(file));
  const version = new Map([[5023,'26.3'],[5136,'26.4']]).get(dataVersion);
  const requirement = version ? 'Minecraft Java ' + version : 'Minecraft Java with data version ' + dataVersion;
  if (selected) {
    const game = await readClientJarVersion(selected).catch(() => undefined);
    if (!game) throw new ClientNeeded(requirement,'Kit couldn’t read that file as a Minecraft client.');
    if (game.dataVersion !== dataVersion) throw new ClientNeeded(requirement,'You selected Minecraft Java ' + game.id + '.');
    return pinSource(dir,number,game.id,selected,id);
  }
  const local = version ? localClientCandidates(version).map(c => c.path) : [];
  for (const jar of new Set([client,prior?.jar,...local])) {
    if (!jar) continue;
    const game = await readClientJarVersion(jar).catch(() => undefined);
    if (game?.dataVersion !== dataVersion) continue;
    return pinSource(dir,number,game.id,jar,id);
  }
  throw new ClientNeeded(requirement);
}

export function starter(source: ReleaseSource, credit?:DefaultCredit): Writing {
  const {width,height,depth,blocks} = source.draft.schematic;
  const title = versionDisplayName(basename(source.dir),source.draft.number).split(' ').slice(0,-1).join(' ');
  const names = source.volume.states.map(state => state.name.replace(/^minecraft:/,''));
  const totals = new Map<string,number>();
  for (const index of source.volume.cells) if (index) {
    const id = names[index]!;
    totals.set(id,(totals.get(id) ?? 0) + 1);
  }
  const main = [...totals].sort((a,b) => b[1]-a[1]).slice(0,3).map(([name]) => name.replaceAll('_',' '));
  // Existing Briefs without a Build type keep their visual starting point.
  const summary = title + ' occupies a ' + width + ' × ' + depth + ' footprint and stands ' + height +
    (height === 1 ? ' block' : ' blocks') + ' tall. ' + (main.length === 1 ? 'It uses ' : 'Its most common blocks are ') +
    new Intl.ListFormat('en').format(main) + '.';
  return {
    autoExplore:true,
    page:{
      title, summary, category:'Build',
      archetypes:['architectural'],
      credits:credit ? [{...credit}] : [], assumptions:'Counts cover placed materials and listed setup items.',
    },
    evidence:{sha256:source.sha256, gaps:'', questions:[],
      claims:[{kind:'file',file:basename(source.file),source:'Pinned Schematic',claim:summary + ' Occupied positions: ' + blocks}]},
  };
}

/** Seed new drafts only. An editor's existing instructions and claims always take precedence. */
export async function starterWithValidation(source: ReleaseSource, credit?:DefaultCredit): Promise<Writing> {
  const writing = starter(source, credit);
  const brief = await readBrief(source.dir).catch(() => undefined);
  const technical = brief?.buildType === 'technical' || brief?.buildType === 'both';
  const trial = await readValidation(source.dir, source.draft.number, source.sha256).catch(() => undefined);
  const evidence = trial?.evidence;
  const { page } = writing;
  if (technical) {
    page.archetypes = brief.buildType === 'both' ? ['architectural', 'technical'] : ['technical'];
    writing.evidence.questions.push(usageQuestion);
    const pending = 'Player setup and operation still need an in-game check.';
    writing.evidence.gaps = pending;
    page.usage = { text: '', verification: { summary: 'Gameplay pending', evidence: pending, inGame: 'pending' } };
  }
  if (!evidence) return writing;

  // Only generated facts go into player-facing copy. Keep paths and the Brief's free text private.
  const label = (id: string) => id.replace(/^minecraft:/, '').replaceAll('_', ' ');
  const observations = evidence.rates.map(({ item, delta, perHour }) => {
    const change = delta === 0 ? 'stayed the same' : (delta > 0 ? 'rose' : 'fell') + ' by ' + Math.abs(delta);
    return `The ${label(item)} count ${change} (${Number(perHour.toFixed(2))} per hour).`;
  });
  if (evidence.watch) {
    const entity = label(evidence.watch);
    observations.push(evidence.total
      ? `Of ${evidence.total} first sightings of ${entity}, ${evidence.outside} were outside the intended area${evidence.warmupTicks ? ' including warm-up' : ''}.`
      : `There were no new sightings of ${entity} to check containment.`);
  }
  const warmup = evidence.warmupTicks ? ` after ${evidence.warmupTicks.toLocaleString('en-US')} warm-up ticks` : '';
  const measurement = `GameTest measured ${evidence.measureTicks.toLocaleString('en-US')} ticks on flat stone${warmup}. ${observations.join(' ')}`;
  const folder = 'scratch/simulations/' + basename(evidence.path);
  writing.evidence.claims.push(
    { kind: 'gameplay', claim: measurement, file: folder + '/summary.json', source: 'Local GameTest measurements' },
    { kind: 'file', claim: 'Test conditions and Schematic digest', file: folder + '/conditions.json', source: 'Local GameTest setup' },
    { kind: 'file', claim: 'Container samples and first sightings', file: folder + '/observations.jsonl', source: 'Local GameTest observations' },
  );
  if (page.usage) {
    const caveat = 'The simulation used Normal difficulty with no players. Client placement, other terrain and live server behaviour remain untested.';
    page.usage.verification = { summary: measurement, evidence: caveat, inGame: 'partial' };
    writing.evidence.gaps = [caveat, ...trial.reasons].join(' ');
    if (trial.status !== 'passed') writing.evidence.questions.push('Review the simulation limits and failures before making performance claims.');
  }
  return writing;
}

export const shots = ['hero','approach','overview','evening'] as const;
const captions = ['Three-quarter view of ','Approach to ','Elevated view of ','Low-angle view of '];
export type Scene = Partial<Environment> & {landscape:Photo['landscape']; light:Photo['light']|'auto'};
type Shoot = (source:ReleaseSource,scene:Scene) => Promise<string[]>;

function collection(candidates:GalleryState['candidates']) {
  const sets = [];
  for (const landscape of new Set(candidates.map(c => c.landscape))) {
    const views = shots.map(id => candidates.filter(c => c.landscape === landscape &&
      new RegExp('_standard_' + id + '(_[0-9]+)?\\.png$').test(c.file)));
    if (views.every(v => v.length === 1)) sets.push(views.map(v => v[0]!));
  }
  return sets.length === 1 ? sets[0] : undefined;
}

export async function prepareGallery(source:ReleaseSource, shoot:Shoot, scene?:Scene, expectedToken?:string, initial?:Scene) {
  const state = await galleryState(source);
  if (expectedToken && state.token !== expectedToken) throw Error('Gallery changed. Reopen before shooting.');
  let views = !scene && collection(state.candidates);
  let recipe: Scene | undefined;
  if (!views) {
    recipe = scene ?? initial ?? {landscape:suggestedLocation(source.volume),light:'auto'};
    const files = await shoot(source,recipe);
    const latest = await openSource(source.dir);
    if (source.sha256 !== latest.sha256 || source.version !== latest.version || source.draft.clientHash !== latest.draft.clientHash)
      throw Error('Version changed during the shoot. Reopen Release.');
    const {candidates} = await galleryState(source);
    views = shots.map(id => {
      const shot = new RegExp('_(standard|custom)_' + id + '(-[a-z-]+)?(_[0-9]+)?\\.png$');
      const photo = candidates.find(c => files.includes(c.file) && shot.test(c.file));
      if (!photo) throw Error('Studio did not return the ' + id + ' photo. Try again in Gallery.');
      return photo;
    });
  }
  const writing = await readJson<Writing>(join(source.dir,'release','writing.json'));
  const title = writing?.page.title || basename(source.dir);
  await saveGallery(source,{token:state.token,recipe,landscape:views[0]!.landscape,photos:views.map((view,i) => ({
    ...view,id:shots[i]!,alt:captions[i]! + title + ' in ' + view.landscape.replaceAll('-',' ') + '.',
  }))});
}

export async function prepareExplore(source:ReleaseSource, render?:RenderPlan, replaceToken?:string) {
  const {writing,editToken} = await inputs(source);
  const {page,evidence} = writing;
  // Older Kit starters have no Explore field. Leave independently authored pages alone.
  const automatic = writing.autoExplore ?? evidence.claims.some(c => c.source === 'Pinned Schematic' && c.kind === 'file');
  const replacing=replaceToken!==undefined;
  const locked=evidence.sha256!==source.sha256 || await readJson(join(source.dir,'release','approvals.json'));
  if (replacing) {
    if (locked || !automatic || replaceToken!==editToken || !page.explore?.length || page.usage?.illustration || writing.hidden?.usage?.illustration ||
        !page.explore.every(f=>['floor-plan','upper-plan'].includes(f.asset)) || !render)
      throw Error('Only an unapproved draft with Kit floor plans can be updated. Recheck the draft.');
  } else if (locked || !automatic || page.explore) return;

  const {gallery,assets,files,errors} = await readGallery(source);
  const check = async () => {
    const latest = await openSource(source.dir);
    if ((await inputs(latest)).editToken !== editToken || await readJson(join(source.dir,'release','approvals.json')))
      throw Error('Release changed while preparing Explore. Reopen the draft.');
  };
  let message;
  if (render) {
    try {
      const plans = explorePlans(source.volume);
      if (replacing) {
        if (!plans.length) throw Error('No interior views available for this Version.');
        for (const {feature} of plans) {
          if (assets[feature.asset]) throw Error('A photo already uses this illustration ID.');
        }
        const illustrations=Object.fromEntries(plans.map(p=>[p.feature.asset,p.plan]));
        const next={...writing,page:{...page,explore:plans.map(p=>p.feature)}};
        await createIllustrations(source,illustrations,render,check,{writing,save:async()=>{
          await check();
          await correct(source,editToken,'writing',next);
        }});
        return 'Replaced the floor plans. Review the new views and labels. Usage is unchanged.';
      }
      if (plans.length && plans.every(p => !assets[p.feature.asset])) {
        const illustrations = Object.fromEntries(plans.map(p => [p.feature.asset,p.plan]));
        if (await createIllustrations(source,illustrations,render,check))
          page.explore = plans.map(p => p.feature);
      }
    } catch (error) {
      if (replacing) throw error;
      message = 'Could not render the interior. ' + (error as Error).message;
    }
  }
  if (!page.explore && page.archetypes.includes('architectural') && !errors.length) {
    const ids = gallery.photos;
    const asset = ids.find(id => /_(standard|custom)_overview(?:-|_|\.)/.test(basename(files[assets[id]!.file]!))) ?? ids[0];
    if (asset) {
      page.explore = [{asset,name:'Explore',title:'Exterior',text:assets[asset]!.alt}];
    }
  }
  if (page.explore) {
    await check();
    await correct(source,editToken,'writing',writing);
  }
  return message;
}

async function fillMissingCredit(source:ReleaseSource, credit:DefaultCredit) {
  const {writing,editToken} = await inputs(source);
  const credits = writing.page.credits;
  const first = credits[0];
  // Older editors saved either an empty list or one placeholder row.
  if (!first) credits.push({...credit});
  else if (credits.length === 1 && !first.creator.trim() && !first.url &&
      (!first.contribution.trim() || first.contribution === 'Design and build' || first.contribution === credit.contribution)) {
    first.creator = credit.creator;
    if (!first.contribution.trim()) first.contribution = credit.contribution;
  } else return;
  await correct(source,editToken,'writing',writing);
}

export async function prepareDraft(source: ReleaseSource, shoot:Shoot, render?:RenderPlan, scene?:Scene, credit?:DefaultCredit) {
  const path = (name:string) => join(source.dir,'release',name + '.json');
  if (await readJson(path('approvals'))) return;
  async function seed(name:string, create:()=>unknown) {
    if (await readJson(path(name)) !== undefined) return;
    await writeFile(path(name),JSON.stringify(await create(),null,2) + '\n',{flag:'wx'}).catch(e => {
      if (e.code !== 'EEXIST') throw e;
    });
  }
  await seed('writing',() => starterWithValidation(source,credit));
  if (credit) await fillMissingCredit(source,credit);
  await seed('materials',() => suggestMaterials(source));
  let message;
  if (await readJson(path('gallery')) === undefined) {
    try { await prepareGallery(source,shoot,undefined,undefined,scene); }
    catch (e) { message = 'Photos need attention. ' + (e as Error).message; }
  }
  // AI candidates stay in memory until the writer has inspected the renders.
  const explore = scene ? undefined : await prepareExplore(source,render);
  return [message,explore].filter(Boolean).join(' ') || undefined;
}
