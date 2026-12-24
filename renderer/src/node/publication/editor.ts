import { basename, join } from 'node:path';
import { versionFileName } from '../../core/workspace/names.ts';
import { hash, readJson } from './files.ts';
import { localFile } from './format.ts';
import { galleryState, saveGallery, type GalleryEdits } from './gallery.ts';
import { guidance, type DefaultCredit, type Writing } from './guidance.ts';
import { usageQuestion } from './playerGuide.ts';
import { EditorialError, type Copy, type Editor } from './openai.ts';
import { randomUUID } from 'node:crypto';
import { directedPlans, survey, type Pin } from './explore.ts';
import { cropImage, installArt, loadPlans, type RenderPlan, type StagedArt } from './illustrations.ts';
import { inventoryCounts } from './materials/survival.ts';
import { prepareDraft, prepareExplore, starterWithValidation } from './prepare.ts';
import { correct, inputs, review, type Review } from './review.ts';
import { openSource, type ReleaseSource } from './source.ts';

export interface Proposal {
  token:string;
  editToken:string;
  contextHash:string;
  gallery:GalleryEdits;
  writing:Writing;
  art?:StagedArt;
}

function excerpt(text:string, limit:number) {
  const lines = text.split(/\r?\n/).filter(line =>
    !/(?:[a-z]:[\\/]|file:\/\/|\/(?:home|users|tmp|mnt|var)\/|sk-[\w-]{10,}|api[_ -]?key|password|bearer\s|secret|\.litematic|refs[\\/])/i.test(line));
  const clean = lines.join('\n');
  return clean.length <= limit ? clean : clean.slice(0,limit/2) + '\n…\n' + clean.slice(-limit/2);
}

async function context(source:ReleaseSource) {
  const {width,height,depth,blocks,java} = source.draft.schematic;
  async function text(file:string,limit:number) {
    try {
      const raw=(await localFile(source.dir,join(source.dir,file))).toString('utf8');
      // Version headers repeat the block counts. Keep design evidence even
      // when a long change log would push it out of the excerpt.
      const body=file.endsWith('.notes.md') ? raw.replace(/<!-- AGENT:[\s\S]*?-->/g,'')
        .replace(/^  - by (?:Family|block):.*$/gm,'') : raw;
      const player=body.match(/^## Player experience\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/mi);
      return excerpt(player ? player[0]+'\n'+body.replace(player[0],'') : body,limit);
    }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new EditorialError('Cannot safely read the Brief or notes.');
      return '';
    }
  }
  const counts = new Map<string,number>();
  for (const index of source.volume.cells) if (index) {
    const name = source.volume.states[index]!.name.replace(/^minecraft:/,'');
    counts.set(name,(counts.get(name) ?? 0)+1);
  }
  return {
    build:basename(source.dir),version:source.version,width,height,depth,blocks,java,
    placedBlocks:Object.fromEntries([...counts].sort((a,b) => b[1]-a[1]).slice(0,120)),
    brief:await text('brief.md',4000),
    notes:await text(versionFileName(basename(source.dir),source.draft.number,'notes'),12000),
  };
}

const fingerprint = (data:unknown) => hash(JSON.stringify(data));
const changed = () => new EditorialError('The draft or source changed. Recheck before requesting AI edits again.');
const invalid = () => new EditorialError('The AI draft failed validation. Your local work is unchanged.');

function clean(value:string, limit=1800) {
  const text = value.trim();
  if (!text || text.length > limit || /[\u0000-\u0008]|https?:|(?:[a-z]:[\\/]|file:\/\/|\/(?:home|users|tmp|mnt|var)\/|sk-[\w-]{10,}|(?:refs|scratch|builds)[\\/])|\.(?:litematic|json|md|png)\b/i.test(text))
    throw invalid();
  return text;
}

function label(value:string) {
  const text=clean(value,64);
  if (text.split(/\s+/).length>5 || /[.!?\n]/.test(text))
    throw new EditorialError('The proposed Explore labels were too wordy. Your draft is unchanged.');
  return text;
}

/** An editing pass can curate new candidates. Existing tours keep their
 * exact order, assets and coordinates during an ordinary copy edit. */
function merge(result:Review, gallery:GalleryEdits, copy:Copy, art?:StagedArt, pins?:Map<string,Pin[]>) {
  const writing = structuredClone(result.writing);
  const {page,evidence} = writing;
  page.title = clean(copy.title,120);
  page.category = clean(copy.category,80);
  page.summary = clean(copy.summary);
  if (copy.assumptions.trim()) page.assumptions = clean(copy.assumptions);
  if (copy.questions.length > 3) throw invalid();
  evidence.questions = [...new Set([...evidence.questions,...copy.questions.map(q => clean(q,400))])];
  const features=page.explore ?? [];
  const selected=new Set<string>();
  if (!art && copy.explore.length!==features.length) throw invalid();
  const tour=copy.explore.map((edit,i)=>{
    const feature=art ? features.find(f=>f.asset===edit.asset) : features[i];
    if (!feature || edit.asset!==feature.asset || (art && selected.has(edit.asset))) throw invalid();
    selected.add(edit.asset);
    feature.title=label(edit.title);
    feature.text=clean(edit.text,200);
    if (feature.text.split(/\s+/).length>18)
      throw new EditorialError('Explore needs a shorter caption. Your draft is unchanged.');
    if (art) {
      const item=art.selected[edit.asset]!;
      item.plan.alt=clean(edit.alt,400);
      item.plan.subject=feature.title;
    }
    const marks=pins?.get(edit.asset) ?? feature.markers ?? [];
    if (!art && edit.markers.length!==marks.length) throw invalid();
    const used=new Set<number>();
    const markers=edit.markers.map(({index,title,text},j)=>{
      const mark=marks[index];
      if (!mark || used.has(index) || (!art && index!==j)) throw invalid();
      used.add(index);
      return {x:mark.x,y:mark.y,title:label(title),text:label(text)};
    });
    if (markers.length) feature.markers=markers;
    else delete feature.markers;
    return feature;
  });
  if (tour.length) page.explore=tour;
  else delete page.explore;
  if (art) {
    for (const key of Object.keys(art.selected)) if (!selected.has(key)) delete art.selected[key];
    writing.autoExplore=!!tour.length;
    if (tour.length && writing.hidden) {
      delete writing.hidden.explore;
      delete writing.hidden.autoExplore;
    }
  }
  // A visual draft is a starting point. Decide whether to teach an activity
  // only after the writer has seen both the notes and the rendered candidates.
  if (art && !page.usage && !writing.hidden?.usage && (copy.type !== 'architectural' || copy.usage.trim())) {
    if (!page.archetypes.includes('technical')) page.archetypes.push('technical');
    const pending='Player actions and results have not been verified in game.';
    page.usage={text:'',verification:{summary:'Gameplay pending',evidence:pending,inGame:'pending'}};
    evidence.gaps ||= pending;
    evidence.questions.push(usageQuestion);
  }
  if (page.usage) {
    const usage=page.usage;
    const text=copy.usage.trim() ? clean(copy.usage) : '';
    if (text.split(/\s+/).length>90 || /^\s*(?:[-*•]|(?:step\s+)?\d+[.)])\s/im.test(text) || text.split(/\n\s*\n/).length>2)
      throw new EditorialError('The suggested Usage was too long or formatted as a list. Your draft is unchanged.');
    if (text) usage.text=text;
    else if (!usage.text && !evidence.questions.length) throw invalid();
    if (!usage.note && copy.note.trim()) usage.note=clean(copy.note,600);
    if (!usage.tasks && copy.tasks.length) usage.tasks=copy.tasks.map(t=>{
      if (!t.steps.length) throw invalid();
      return {title:clean(t.title,120),steps:t.steps.map(step=>clean(step,600))};
    });
    if (!usage.illustration && copy.reference) {
      const target=tour.find(f=>f.asset===copy.reference);
      if (!target) throw invalid();
      usage.illustration={asset:target.asset,label:target.title};
    }
  }
  const remaining = new Map(gallery.photos.map(p => [p.id,p]));
  const photos = copy.photos.map(({id,alt}) => {
    const original = remaining.get(id);
    if (!original) throw invalid();
    remaining.delete(id);
    return {...original,alt:clean(alt,400)};
  });
  if (remaining.size || guidance(writing,evidence.sha256).errors.some(e => e.startsWith('Remove the unsupported rate'))) throw invalid();
  return {writing,art,gallery:{token:gallery.token,landscape:gallery.landscape,photos}};
}

type Preview = (png:Buffer)=>string;
async function direct(source:ReleaseSource, editor:Editor, facts:Awaited<ReturnType<typeof context>>, page?:Writing['page']) {
  const {detected,entities,supplies}=inventoryCounts(source.volume);
  const draft=page && {title:page.title,summary:page.summary,category:page.category,
    usage:page.usage?.text,note:page.usage?.note,tasks:page.usage?.tasks};
  const spatial=survey(source.volume);
  const direction=await editor.direct({...facts,draft,spatial,detected,entities,supplies});
  // Perspective can make unrelated parts look attached. Give the writer
  // measured extents without repeating the planner's full sample set.
  const bounds=Object.fromEntries(spatial.locations.slice(0,100).map(l=>[l.block,l.bounds]));
  return {direction,bounds};
}

type ShootPlan = Awaited<ReturnType<typeof direct>>;
type Planning = { render:RenderPlan; shootPlan?:never } | { shootPlan:ShootPlan; render?:RenderPlan };
export async function propose(source:ReleaseSource, editor:Editor, preview:Preview, expected?:string,
  planning?:Planning):Promise<Proposal> {
  const facts = await context(source);
  const thumbs = new Map<string,string>();
  const result = await review(source.dir,(file,png) => {
    if ((planning ? /^photo-/ : /^(photo|illustration)-/).test(file) && thumbs.size < 8) thumbs.set(file,preview(png));
  });
  const {manifest,writing,report,token} = result;
  if (result.approved || (expected && expected !== token) || manifest.schematic.sha256 !== source.sha256 ||
    writing.evidence.sha256 !== source.sha256) throw changed();
  const gallery = await galleryState(source);
  const images:Record<string,string> = {};
  for (const [id,asset] of Object.entries(manifest.assets)) {
    if (planning && asset.kind==='illustration') continue;
    const image = thumbs.get(asset.file);
    if (!image) throw new EditorialError('Check the selected images. AI supports up to eight views.');
    images[id] = image;
  }
  if (gallery.mismatched || gallery.photos.some(p => !images[p.id])) throw new EditorialError('Repair the gallery before using AI.');
  const replacing=planning && !planning.shootPlan;
  let bounds:ShootPlan['bounds']|undefined;
  const pins=new Map<string,Pin[]>();
  let art:StagedArt|undefined;
  if (planning) {
    if (replacing && gallery.photos.length>=8) throw new EditorialError('Leave room for new illustrations by selecting fewer than eight gallery images.');
    const prior=await loadPlans(source);
    if (await readJson(join(source.dir,'release','approvals.json')) ||
        (writing.hidden?.usage?.illustration && prior?.illustrations[writing.hidden.usage.illustration.asset]) ||
        Object.keys(prior?.illustrations ?? {}).some(id=>!writing.page.explore?.some(f=>f.asset===id)))
      throw new EditorialError('Keep the existing illustrations and use Preview AI edits for this draft.');
    const shootPlan=planning.shootPlan ?? await direct(source,editor,facts,writing.page);
    bounds=shootPlan.bounds;
    const shots=planning.render ? directedPlans(source.volume,shootPlan.direction.views) : [];
    const candidates:NonNullable<Writing['page']['explore']>=[];
    art={prior,selected:{}};
    const batch=randomUUID().slice(0,8);
    for (const {plan,feature,pins:targets} of shots.slice(0,Math.max(0,8-gallery.photos.length))) {
      const id:string='tour-'+batch+'-'+(candidates.length+1);
      if (manifest.assets[id]) throw invalid();
      clean(plan.subject,120);
      const png=cropImage(plan,await planning.render!(plan));
      art.selected[id]={plan,png};
      pins.set(id,targets);
      images[id]=preview(Buffer.from(png));
      candidates.push({...feature,asset:id});
    }
    if (replacing && !candidates.length && writing.page.explore?.length) throw new EditorialError('No new views could be framed. Your draft is unchanged.');
    writing.page.explore=candidates;
    if (writing.page.usage?.illustration && prior?.illustrations[writing.page.usage.illustration.asset])
      delete writing.page.usage.illustration;
  }
  const {water,waterlogged,detected,supplies,entities,warnings} = report.counts;
  const {title,category,summary,archetypes,usage,explore,assumptions} = writing.page;
  const staged=art?.selected;
  const copy = await editor.write({
    ...facts,
    bounds,choosingViews:!!art,
    page:{title,category,summary,archetypes,assumptions,
      // Do not prime image review with the planner's intended subject. A
      // render can miss it entirely. Only pass the measured camera and pins.
      explore:staged ? explore?.map(({asset})=>{
        const {view,selection}=staged[asset]!.plan;
        const camera=typeof view==='object' ? {...view,name:undefined} : view;
        return {asset,camera,selection,markers:pins.get(asset)};
      }) : explore,
      usage:usage && {...usage,verification:usage.verification?.inGame}},
    gallery:manifest.gallery,illustrations:art ? undefined : explore?.map(({asset})=>({asset,alt:manifest.assets[asset]?.alt})),
    setup:{water,waterlogged,detected,supplies,entities,warnings},
    rawIngredients:result.raw,questions:writing.evidence.questions,
  },images);
  const proposal=merge(result,gallery,copy,art,pins);
  if (planning?.shootPlan && copy.type==='technical' && !archetypes.includes('technical')) proposal.writing.page.archetypes=['technical'];
  if (replacing && manifest.explore?.length && !proposal.writing.page.explore?.length)
    throw new EditorialError('No new views passed image review. Your draft is unchanged.');
  return {token,editToken:result.editToken,contextHash:fingerprint(facts),...proposal};
}

export async function applyProposal(dir:string, proposal:Proposal) {
  const source = await openSource(dir);
  const latest = await review(dir);
  if (latest.approved || latest.token !== proposal.token || latest.editToken !== proposal.editToken ||
      fingerprint(await context(source)) !== proposal.contextHash) throw changed();
  const gallery = await galleryState(source);
  if (gallery.token !== proposal.gallery.token) throw changed();
  const save=async()=>{
    await correct(source,latest.editToken,'writing',proposal.writing);
    if (!gallery.photos.length) return;
    try {
      await saveGallery(source,proposal.gallery);
    } catch (error) {
      const current = await inputs(source);
      if (fingerprint(current.writing) === fingerprint(proposal.writing))
        await correct(source,current.editToken,'writing',latest.writing);
      throw error;
    }
  };
  if (proposal.art) {
    if (await readJson(join(dir,'release','approvals.json'))) throw changed();
    await installArt(source,proposal.art,latest.writing,save);
  } else await save();
}

export function aiFailure(e:unknown) {
  return e instanceof EditorialError ? e.message : 'AI editing could not finish. Check the local draft.';
}

export async function firstPass(source:ReleaseSource, editor:Editor, preview:Preview,
  shoot:Parameters<typeof prepareDraft>[1], render?:Parameters<typeof prepareDraft>[2], credit?:DefaultCredit) {
  const path = (name:string) => join(source.dir,'release',name+'.json');
  // A prior local release or failed attempt is never a reason to spend again.
  if (await readJson(path('writing')) || await readJson(path('approvals')) || await readJson(path('gallery')))
    return prepareDraft(source,shoot,render,undefined,credit);
  let shootPlan;
  let originalFacts;
  try {
    originalFacts=await context(source);
    shootPlan=await direct(source,editor,originalFacts);
    if (fingerprint(await context(await openSource(source.dir)))!==fingerprint(originalFacts)) throw changed();
  }
  catch (e) {
    const local = await prepareDraft(source,shoot,render,undefined,credit);
    return [aiFailure(e),'Kit prepared a local draft.',local].filter(Boolean).join(' ');
  }
  const local = await prepareDraft(source,shoot,render,shootPlan.direction,credit);
  const initial = fingerprint(await starterWithValidation(source,credit));
  try {
    const current = await openSource(source.dir);
    const before = await review(source.dir);
    if (fingerprint(await context(current))!==fingerprint(originalFacts)) throw changed();
    if (current.sha256 !== source.sha256 || fingerprint(before.writing) !== initial ||
        await readJson(path('approvals'))) throw changed();
    const proposal = await propose(current,editor,preview,before.token,{render,shootPlan});
    await applyProposal(source.dir,proposal);
    return ['AI prepared the first draft. Review the copy, images and remaining questions.',local].filter(Boolean).join(' ');
  } catch (e) {
    // A failed editorial pass must not leave a newly seeded page stranded.
    // Re-read the draft first so concurrent edits and approvals win.
    const fallback=await openSource(source.dir).then(async current=>{
      if (current.sha256===source.sha256 &&
          fingerprint((await inputs(current)).writing)===initial)
        return prepareExplore(current,render);
    }).catch(()=>undefined);
    return [aiFailure(e),'The local draft is available.',local,fallback].filter(Boolean).join(' ');
  }
}
