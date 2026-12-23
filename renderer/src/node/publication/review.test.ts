import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { strToU8, zipSync } from 'fflate';
import { encode } from 'fast-png';
import { litematic } from '../../core/schematic/test-litematic.ts';
import { openSource, pinSource } from './source.ts';
import { writeJson } from './files.ts';
import { galleryState, saveGallery } from './gallery.ts';
import { approve, correct, review, exportRelease } from './review.ts';
import { createIllustrations } from './illustrations.ts';
import { prepareExplore, prepareDraft, prepareGallery, starter, startDraft } from './prepare.ts';
import { applyProposal, firstPass, propose } from './editor.ts';
import { openAI, type Copy } from './openai.ts';

const roots: string[] = [];
const defaultCredit = {creator:'Studio',contribution:'Build design'};
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, {recursive:true, force:true});
});

async function fixture(side=1) {
  const root = await mkdtemp(join(tmpdir(), 'release-'));
  roots.push(root);
  const dir = join(root, 'tile');
  const out = join(dir, 'exports', 'v001');
  const release = join(dir, 'release');
  await mkdir(out, {recursive:true});
  await mkdir(join(release,'icons'), {recursive:true});
  const file = join(dir, 'tile_v001.litematic');
  await writeFile(file, litematic([{ name:'floor', position:[0,0,0], size:[side,side,side],
    table:[{name:'minecraft:air'}, {name:'minecraft:stone'}], cells:new Uint8Array(side**3).fill(1) }], {name:'Tile v001'}));
  const jar = join(root, 'client.jar');
  await writeFile(jar, zipSync({'version.json':strToU8('{"id":"26.3","world_version":5023}')}));
  const source = await pinSource(dir, 1, '26.3', jar);
  const png = encode({width:1,height:1,channels:4,data:new Uint8Array([48,32,64,255])});
  const photo = join(out,'v001_tile_lakeside_custom.png');
  await writeFile(photo, png);
  await writeFile(join(release,'icons','stone.png'), png);
  await writeJson(join(release,'materials.json'), {bases:['stone'],display:{stone:{
    name:'Stone',stack:64,icon:'stone.png',reason:'Synthetic art'}}});
  const { token, candidates } = await galleryState(source);
  await saveGallery(source, {token, landscape:'lakeside', photos:[{...candidates[0]!,id:'hero',alt:'Tile'}]});
  const writing = {
    page:{title:'Tile',category:'Floor',summary:'One block',archetypes:['architectural'],credits:[{creator:'A',contribution:'Floor'}]},
    evidence:{sha256:source.sha256,claims:[{claim:'Tile',source:'Private plan',kind:'file'}],gaps:'',questions:[] as string[]},
  };
  const save = () => writeJson(join(release,'writing.json'), writing);
  await save();
  return {dir, source, photo, file, save, writing};
}

const edited = (ids = ['hero']):Copy => ({
  type:'architectural',note:'',reference:'',tasks:[],title:'Stone bench',category:'Workshop',summary:'Stone work surface',assumptions:'Bring tools.',
  usage:'Test in a copy first.',questions:['Where should it face?'],explore:[],
  photos:ids.map(id => ({id,alt:'View of ' + id})),
});

function simulated(...answers:unknown[]) {
  const requests: {model:string;store:boolean;text:{format:{strict:boolean}};input:{content:{type:string;text?:string}[]}[]}[] = [];
  const editor = openAI('sk-testing-only', async (_,init) => {
    requests.push(JSON.parse(String(init?.body)));
    const answer = answers.shift();
    if (!answer) return new Response('sk-testing-only',{status:401});
    return Response.json({status:'completed',usage:{input_tokens:100,output_tokens:10},
      output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(typeof answer==='function' ? answer(JSON.parse(requests.at(-1)!.input[0]!.content[0]!.text!)) : answer)}]}]});
  });
  return {editor,requests};
}

const direction = {landscape:'lake',light:'Clear day',ground:'level',surface:'sand',relief:67,vegetation:45,waterline:0,views:[
  {subject:'Playing surface',space:0,box:[0,0,0,2,2,2],pitch:90,from:'north',markers:[{block:'stone',at:[1,2,1]}]},
]};
const render = async ({size:[width,height]}:{size:[number,number]}) =>
  encode({width,height,channels:4,data:new Uint8Array(width*height*4).fill(255)});
interface DraftInput {page:{explore:{asset:string}[]}}
function game({page}:DraftInput,ids?:string[]) {
  const asset=page.explore[0]!.asset;
  return {...edited(ids),type:'both',usage:'Take turns marking one square.',reference:asset,
    note:'Leave the middle clear.',tasks:[{title:'Reset',steps:['Remove all pieces.']}],
    explore:[{asset,title:'Playing surface',text:'Opening positions',alt:'Nine squares',markers:[{index:0,title:'Center',text:'Free space'}]}]};
}

it('uses rendered evidence to add Usage to a visual starter and keeps verification pending',async () => {
  const {dir,source,photo} = await fixture(3);
  for (const field of ['writing','gallery']) await rm(join(dir,'release',field+'.json'));
  await writeFile(join(dir,'brief.md'),'Workshop bench\npassword: private-test');
  await writeFile(join(dir,'tile_v001.notes.md'),'<!-- AGENT: draft hint -->\n'+ 'a'.repeat(15000)+'\n## Player experience\nTake turns.\n## Design\n');
  const ids = ['overview','hero','approach','evening'];
  const {editor,requests} = simulated(direction,(input:DraftInput)=>game(input,ids));
  const run = () => firstPass(source,editor,() => 'data:image/png;base64,dGVzdA==',async (_,scene) => {
    expect(scene).toMatchObject(direction);
    const files = ids.map(id => 'v001_tile_lakeside_standard_'+id+'.png');
    for (const file of files) await writeFile(join(dir,'exports','v001',file),await readFile(photo));
    return files;
  },render,defaultCredit);
  expect(await run()).toContain('AI prepared');
  const recipe = (await galleryState(source)).recipe;
  expect(recipe).toMatchObject({landscape:'lake',light:'Clear day',ground:'level',surface:'sand',relief:67,vegetation:45,waterline:0});
  expect(recipe).not.toHaveProperty('views');
  await run();
  expect(requests.map(r => r.model)).toEqual(['gpt-5.4','gpt-5.4']);
  expect(requests.every(r => r.store === false && r.text.format.strict)).toBe(true);
  expect(JSON.stringify(requests)).toContain('Workshop bench');
  expect(JSON.stringify(requests)).toContain('Take turns.');
  expect(JSON.stringify(requests)).toContain('locations');
  expect(JSON.stringify(requests[1]!.input)).not.toContain('Playing surface');
  expect(JSON.parse(requests[1]!.input[0]!.content[0]!.text!).bounds).toEqual({stone:[0,0,0,2,2,2]});
  expect(JSON.stringify(requests)).not.toMatch(/draft hint|private-test|sk-testing-only|client\.jar|\.litematic/);
  expect(requests[1]!.input[0]!.content.filter(c => c.type === 'input_image')).toHaveLength(5);
  expect(editor.usage.usd).toBeCloseTo(0.0008,7);
  const result = await review(dir);
  expect(result.manifest.credits).toEqual([defaultCredit]);
  expect(result.manifest.gallery.photos).toEqual(ids);
  expect(result.manifest.explore?.[0]).toMatchObject({title:'Playing surface',markers:[{title:'Center',x:50,y:expect.closeTo(50,1)}]});
  expect(result.writing.page.usage).toMatchObject({text:'Take turns marking one square.',note:'Leave the middle clear.',
    tasks:[{title:'Reset',steps:['Remove all pieces.']}],illustration:{asset:result.manifest.explore![0]!.asset},verification:{inGame:'pending'}});
  expect(result.writing.evidence.questions).toHaveLength(2);
  expect(result.approved).toBe(false);
});

it('stages new art for an existing draft, validates the selection and preserves previous plans on apply',async()=>{
  const {dir,source}=await fixture(3);
  const {editor}=simulated(direction,game,direction,(input:DraftInput)=>({...game(input),reference:'bogus'}),direction,game);
  const preview=()=>propose(source,editor,()=> 'image',undefined,{render});
  const first=await preview();
  expect((await review(dir)).manifest.explore).toBeUndefined();
  const folder=join(dir,'release','illustrations');
  expect(await readdir(folder)).toEqual([]);
  await applyProposal(dir,first);
  const old=(await review(dir)).manifest.explore![0]!.asset;
  await expect(preview()).rejects.toThrow(/validation/);
  expect((await review(dir)).manifest.explore![0]!.asset).toBe(old);
  const next=await preview();
  await applyProposal(dir,next);
  const page=(await review(dir)).manifest;
  expect(page.explore![0]!.asset).not.toBe(old);
  expect(page.usage?.illustration?.asset).toBe(page.explore![0]!.asset);
  expect(await readdir(folder)).toContain('before-'+page.explore![0]!.asset+'.json');
  await expect(applyProposal(dir,first)).rejects.toThrow(/changed/);
});

it('omits redundant images, keeps a visual page free of Usage and respects that decision on reopen', async()=>{
  const {dir,source}=await fixture(3);
  const {editor,requests}=simulated(direction,{...edited(),usage:'',questions:[]});
  const proposed=await propose(source,editor,()=> 'image',undefined,{render});
  expect(requests[0]!.input[0]!.content[0]!.text).toContain('One block');
  await applyProposal(dir,proposed);
  await prepareDraft(source,async()=>[],render);
  const {manifest,writing}=await review(dir);
  expect(manifest.usage).toBeUndefined();
  expect(manifest.explore).toBeUndefined();
  expect(writing.autoExplore).toBe(false);
  expect(Object.keys(manifest.assets)).toEqual(['hero']);
  expect(await readdir(join(dir,'release','illustrations'))).toEqual([]);
});

it('keeps a local view when image review fails and does not spend again on reopening',async()=>{
  const {dir,source}=await fixture(3);
  for (const field of ['writing','gallery']) await rm(join(dir,'release',field+'.json'));
  const {editor,requests}=simulated(direction);
  const run=()=>firstPass(source,editor,()=> 'image',async()=>[],render);
  expect(await run()).toContain('local draft');
  expect((await review(dir)).manifest.explore?.[0]?.asset).toBe('floor-cutaway');
  await run();
  expect(requests).toHaveLength(2);
});

it('rejects an unknown pin and stays local when the notes change before apply',async()=>{
  const {dir,source}=await fixture(3);
  const {editor}=simulated(direction,(input:DraftInput)=>{
    const copy=game(input);
    copy.explore[0]!.markers[0]!.index=8;
    return copy;
  },direction,game);
  const preview=()=>propose(source,editor,()=> 'image',undefined,{render});
  await expect(preview()).rejects.toThrow(/validation/);
  const pending=await preview();
  await writeFile(join(dir,'tile_v001.notes.md'),'## Player experience\nRevised rules.');
  await expect(applyProposal(dir,pending)).rejects.toThrow(/changed/);
  expect((await review(dir)).manifest.explore).toBeUndefined();
});

it('keeps a local draft on API failure without retrying or surfacing response bodies',async () => {
  const {dir,source} = await fixture();
  for (const field of ['writing','gallery']) await rm(join(dir,'release',field+'.json'));
  const {editor,requests} = simulated();
  const run = () => firstPass(source,editor,() => '',async () => []);
  const message = await run();
  expect(message).toContain('local draft');
  expect(message).not.toContain('sk-testing-only');
  await run();
  expect(requests).toHaveLength(1);
  expect((await review(dir)).manifest.title).toBe('Tile');
});

it('previews copy without writing, guards credit and rejects invalid or stale suggestions',async () => {
  const {dir,source,writing,save} = await fixture();
  const {editor} = simulated(edited(['hero','hero']),{...edited(),approval:true},edited());
  const preview = () => propose(source,editor,() => 'thumbnail');
  await expect(preview()).rejects.toThrow(/validation/);
  await expect(preview()).rejects.toThrow(/invalid draft/);
  const changes = await preview();
  expect(changes.writing.page.title).toBe('Stone bench');
  expect(changes.writing.page.credits).toEqual(writing.page.credits);
  expect((await review(dir)).manifest.title).toBe('Tile');
  writing.page.title = 'Hand edited';
  await save();
  await expect(applyProposal(dir,changes)).rejects.toThrow(/changed/);
  expect((await review(dir)).manifest.title).toBe('Hand edited');
});

it('does not infer player instructions from suggestive names or a collection of parts',async()=>{
  const {source}=await fixture(3);
  const volume=source.volume;
  const names=['hopper','furnace','chest','lever'];
  const states=[volume.states[0]!,...names.map(id=>({name:'minecraft:'+id,properties:{}}))];
  const cells=volume.cells.map((_,i)=>1+i%names.length);
  const draft=starter({...source,dir:join(source.dir,'automatic-smelter'),volume:{...volume,cells,states}});
  expect(draft.page.usage).toBeUndefined();
  expect(draft.page.category).toBe('Build');
  expect(draft.page.archetypes).toEqual(['architectural']);
  expect(draft.evidence.questions).toEqual([]);
});

it('starts from just a Version, shoots once and keeps later edits on reopen', async () => {
  const {dir,source,file} = await fixture();
  await rm(join(dir,'release'),{recursive:true});
  const pinned = await startDraft(file,1,{client:source.jar});
  let shoots = 0;
  const shoot = async () => {
    shoots++;
    const files = ['hero','approach','overview','evening'].map(id => 'v001_tile_lakeside_standard_' + id + '.png');
    for (const name of files) await writeFile(join(dir,'exports','v001',name),await readFile(join(dir,'exports','v001','v001_tile_lakeside_custom.png')));
    return files;
  };
  await prepareDraft(pinned,shoot);
  const first = await review(dir);
  expect(first.manifest.gallery.photos).toEqual(['hero','approach','overview','evening']);
  expect(first.manifest.explore?.[0]).toMatchObject({asset:'overview'});
  first.writing.page.explore![0]!.title = 'Custom tour';
  expect(first.writing.page.title).toBe('Tile');
  expect(first.writing.page.credits).toEqual([]);
  expect(first.approved).toBe(false);
  first.writing.page.title = 'Hand edited';
  await correct(pinned,first.editToken,'writing',first.writing);
  await prepareDraft(pinned,shoot);
  expect((await review(dir)).manifest.title).toBe('Hand edited');
  expect((await review(dir)).manifest.explore?.[0]?.title).toBe('Custom tour');
  expect(shoots).toBe(1);
});

it('uses a default credit on new drafts and keeps per-Release edits when the default changes',async()=>{
  const {dir,source} = await fixture();
  await rm(join(dir,'release','writing.json'));
  await prepareDraft(source,async()=>[],undefined,undefined,defaultCredit);
  const first = await review(dir);
  expect(first.manifest.credits).toEqual([defaultCredit]);
  expect(first.errors).toEqual([]);
  const custom = [{creator:'A',contribution:'Design',url:'https://example.org'}, {creator:'B',contribution:'Build'}];
  first.writing.page.credits = custom;
  await correct(source,first.editToken,'writing',first.writing);
  await prepareDraft(source,async()=>[],undefined,undefined,{...defaultCredit,creator:'New name'});
  expect((await review(dir)).manifest.credits).toEqual(custom);
});

it('fills empty legacy credits once and leaves incomplete third-party attribution for review',async()=>{
  const {dir,source,writing,save} = await fixture();
  const reopen = async () => {
    await prepareDraft(source,async()=>[],undefined,undefined,defaultCredit);
    return review(dir);
  };
  writing.page.credits = [];
  await save();
  expect((await reopen()).manifest.credits).toEqual([defaultCredit]);
  expect((await reopen()).manifest.credits).toEqual([defaultCredit]);
  writing.page.credits = [{creator:' ',contribution:'Design and build'}];
  await save();
  expect((await reopen()).manifest.credits).toEqual([{creator:'Studio',contribution:'Design and build'}]);
  writing.page.credits = [{creator:'',contribution:'Inspiration'}];
  await save();
  const incomplete = await reopen();
  expect(incomplete.manifest.credits).toEqual(writing.page.credits);
  expect(incomplete.errors.join()).toContain('/credits');
  const linked = {creator:'',contribution:'Build design',url:'https://example.org'};
  writing.page.credits = [linked];
  await save();
  expect((await reopen()).manifest.credits).toEqual([linked]);
});

it('does not fill a removed credit after approval',async()=>{
  const {dir,source,writing,save} = await fixture();
  const first = await review(dir);
  await approve(dir,first.token,first.checks);
  writing.page.credits = [];
  await save();
  await prepareDraft(source,async()=>[],undefined,undefined,defaultCredit);
  const revised = await review(dir);
  expect(revised.manifest.credits).toEqual([]);
  expect(revised.approved).toBe(false);
});

it('adds Explore to a previous starter with custom photo IDs, preserving edits and mixed Usage', async () => {
  const {dir,source,writing,save} = await fixture();
  writing.evidence.claims[0]!.source = 'Pinned Schematic';
  writing.page.title = 'A revised title';
  writing.page.archetypes.push('technical');
  Object.assign(writing.page,{usage:{text:'My instructions'}});
  await save();
  const state = await galleryState(source);
  state.photos[0]!.id = 'photo-1';
  await saveGallery(source,state);
  const noShoot = async () => { throw Error('Gallery already exists'); };
  await prepareDraft(source,noShoot);
  const {manifest} = await review(dir);
  expect(manifest.explore?.[0]?.asset).toBe('photo-1');
  expect(manifest.title).toBe('A revised title');
  expect(manifest.usage?.text).toBe('My instructions');
  writing.page.archetypes = ['technical'];
  await save();
  await prepareDraft(source,noShoot);
  expect((await review(dir)).manifest.explore).toBeUndefined();
});

it('keeps a usable tour on render failure without leaving broken plans or overriding an opt-out', async () => {
  const {dir,source,writing,save} = await fixture(3);
  writing.evidence.claims[0]!.source = 'Pinned Schematic';
  await save();
  const fail = async () => { throw Error('Renderer unavailable'); };
  expect(await prepareDraft(source,fail,fail)).toContain('Renderer unavailable');
  const first = await review(dir);
  expect(first.errors).toEqual([]);
  expect(first.manifest.explore?.[0]?.asset).toBe('hero');
  expect(await readdir(join(dir,'release','illustrations'))).toEqual([]);
  await correct(source,first.editToken,'writing',{...writing,autoExplore:false});
  await prepareDraft(source,fail,fail);
  expect((await review(dir)).manifest.explore).toBeUndefined();
});

it('exports the exact illustrated plan, never the private preference or the plan source', async () => {
  const {dir,source,writing,save} = await fixture(3);
  Object.assign(writing,{autoExplore:true});
  await save();
  const fail = async () => { throw Error('Unexpected render'); };
  await prepareDraft(source,fail,async ({size:[width,height]}) =>
    encode({width,height,channels:4,data:new Uint8Array(width*height*4).fill(255)}));
  const first = await review(dir);
  expect(first.errors).toEqual([]);
  expect(first.manifest.explore?.[0]?.asset).toBe('floor-cutaway');
  expect(first.manifest).not.toHaveProperty('autoExplore');
  await approve(dir,first.token,first.checks);
  await prepareDraft(source,fail,fail);
  const files = await readdir(await exportRelease(dir));
  expect(files).toContain('illustration-floor-cutaway.png');
  expect(files).not.toContain('plans.json');
});

it('exports a shared image until its last section is hidden, keeping private views available to restore',async()=>{
  const {dir,source,writing,save} = await fixture(3);
  Object.assign(writing,{autoExplore:true});
  await save();
  const fail = async () => { throw Error('Unexpected render'); };
  await prepareDraft(source,fail,async ({size:[width,height]}) =>
    encode({width,height,channels:4,data:new Uint8Array(width*height*4).fill(255)}));
  const first = await review(dir);
  const tour = first.writing.page.explore!;
  const asset = tour[0]!.asset;
  const file = first.manifest.assets[asset]!.file;
  const draft = first.writing;
  draft.hidden = {explore:tour};
  draft.autoExplore = false;
  delete draft.page.explore;
  draft.page.usage = {text:'Open the hatch.',illustration:{asset,label:'Hatch'}};
  await correct(source,first.editToken,'writing',draft);
  const shared = await review(dir);
  expect(shared.errors).toEqual([]);
  expect(shared.manifest.assets[asset]?.file).toBe(file);
  draft.hidden.usage = draft.page.usage;
  delete draft.page.usage;
  await correct(source,shared.editToken,'writing',draft);
  await prepareDraft(source,fail,fail);
  const publicFiles:string[] = [], privateFiles:string[] = [];
  const hidden = await review(dir,id=>publicFiles.push(id),id=>privateFiles.push(id));
  expect(hidden.errors).toEqual([]);
  expect(hidden.writing.hidden).toEqual(draft.hidden);
  expect(hidden.manifest).not.toHaveProperty('explore');
  expect(hidden.manifest).not.toHaveProperty('usage');
  expect(hidden.manifest).not.toHaveProperty('hidden');
  expect(hidden.manifest.assets[asset]).toBeUndefined();
  expect(publicFiles).not.toContain(file);
  expect(privateFiles).toContain(file);
  await approve(dir,hidden.token,hidden.checks);
  expect(await readdir(await exportRelease(dir))).not.toContain(file);
  expect(await readdir(join(dir,'release','illustrations'))).toContain(file);
  draft.page.explore = tour;
  delete draft.hidden.explore;
  await correct(source,hidden.editToken,'writing',draft);
  const restored = await review(dir);
  expect(restored.errors).toEqual([]);
  expect(restored.approved).toBe(false);
  expect(restored.manifest.assets[asset]).toEqual(first.manifest.assets[asset]);
});

it('replaces legacy plans only on request and preserves writing, previous files and verification',async()=>{
  const {dir,source,writing,save}=await fixture(3);
  const old={asset:'floor-plan',name:'Explore',title:'Old plan',text:'Earlier caption'};
  Object.assign(writing,{autoExplore:true});
  Object.assign(writing.page,{explore:[old],usage:{text:'Keep this.'}});
  await save();
  const render=async ({size:[width,height]}:{size:[number,number]})=>
    encode({width,height,channels:4,data:new Uint8Array(width*height*4).fill(255)});
  await createIllustrations(source,{'floor-plan':{subject:'Old',alt:'Old',view:'top-ortho',
    selection:{layers:[0,2]},size:[3,3],crop:'tight'}},render,async()=>{});
  await prepareExplore(source,render);
  const before=await review(dir);
  expect(before.manifest.explore).toEqual([old]);
  await expect(prepareExplore(source,render,'stale')).rejects.toThrow(/Recheck/);
  await expect(prepareExplore(source,async()=>{throw Error('failed');},before.editToken)).rejects.toThrow('failed');
  expect((await review(dir)).manifest.explore).toEqual([old]);
  await prepareExplore(source,render,before.editToken);
  const after=await review(dir);
  expect(after.errors).toEqual([]);
  expect(after.manifest.explore?.[0]?.asset).toBe('floor-cutaway');
  expect(after.manifest.usage?.text).toBe('Keep this.');
  const folder=join(dir,'release','illustrations');
  expect(JSON.parse(await readFile(join(folder,'before-interiors.json'),'utf8')).writing.page.explore).toEqual([old]);
  expect(await readdir(folder)).toContain('illustration-floor-plan.png');
});

it('rejects a narrated pin or numbered Usage, accepting a short label without moving its target',async()=>{
  const {dir,source,writing,save}=await fixture();
  writing.page.archetypes.push('technical');
  const marker={title:'Input',text:'Chest',x:45,y:33};
  Object.assign(writing.page,{usage:{text:'Load items.'},explore:[
    {asset:'hero',name:'Explore',title:'Hall',text:'Smelting',markers:[marker]}]});
  await save();
  const draft=(text:string,usage:string)=>({...edited(),usage,
    explore:[{asset:'hero',alt:'Hall',title:'Hall',text:'Furnace bank',markers:[{index:0,title:'Input',text}]}]});
  const narrated=draft('Chest','Load items.');
  narrated.explore[0]!.text='A B C D E F G H I J K L M N O P Q R S';
  const {editor,requests}=simulated(narrated,draft('The entrance is here.','Load items.'),draft('Upper chest','1. Load items.'),
    draft('Upper chest','Load the chest.'));
  const preview=()=>propose(source,editor,()=> 'preview');
  await expect(preview()).rejects.toThrow(/caption/);
  await expect(preview()).rejects.toThrow(/labels/);
  await expect(preview()).rejects.toThrow(/Usage/);
  expect((await preview()).writing.page.explore![0]!.markers![0]).toEqual({...marker,text:'Upper chest'});
  expect((await review(dir)).writing.page.usage?.text).toBe('Load items.');
  expect(JSON.stringify(requests[0])).toContain('One view per idea');
});

it('uses a complete Studio set for a partial draft and leaves edited sections untouched', async () => {
  const {dir,photo,source} = await fixture();
  const gallery = join(dir,'release','gallery.json');
  await rm(gallery);
  const sections = async () => Promise.all(['writing','materials'].map(name => readFile(join(dir,'release',name + '.json'),'utf8')));
  const before = await sections();
  for (const id of ['overview','evening','approach','hero'])
    await writeFile(join(dir,'exports','v001','v001_tile_lakeside_standard_' + id + '.png'),await readFile(photo));
  await prepareDraft(source,async () => { throw Error('Already have photos'); });
  expect((await review(dir)).manifest.gallery.photos).toEqual(['hero','approach','overview','evening']);
  expect(await sections()).toEqual(before);
  const saved = await readFile(gallery,'utf8');
  const scene = {landscape:'lake',light:'Golden hour'} as const;
  await expect(prepareGallery(source,async () => [],scene,'outdated')).rejects.toThrow(/Gallery changed/);
  await expect(prepareGallery(source,async () => [],scene)).rejects.toThrow(/hero/);
  expect(await readFile(gallery,'utf8')).toBe(saved);
});

it('keeps a failed shoot recoverable and does not regenerate approved work', async () => {
  const {dir,source} = await fixture();
  const gallery = join(dir,'release','gallery.json');
  const saved = await readFile(gallery);
  await rm(gallery);
  const fail = async () => { throw Error('Studio failed'); };
  expect(await prepareDraft(source,fail)).toContain('Studio failed');
  expect((await review(dir)).manifest.title).toBe('Tile');
  await writeFile(gallery,saved);
  const r = await review(dir);
  await approve(dir,r.token,r.checks);
  await rm(gallery);
  expect(await prepareDraft(source,fail)).toBeUndefined();
  expect((await review(dir)).approved).toBe(false);
  await expect(readFile(gallery)).rejects.toMatchObject({code:'ENOENT'});
});

it('blocks open questions, binds approval to warning review and prevents a stale editor action', async () => {
  const {dir, writing, save} = await fixture();
  const first = await review(dir);
  expect(first.errors).toEqual([]);
  expect(first.warnings.join()).toMatch(/notes/);
  expect(first.suggestions.join()).toMatch(/tour/);
  await expect(approve(dir, first.token, [])).rejects.toThrow(/review/i);
  writing.evidence.questions.push('Confirm author');
  await save();
  await expect(approve(dir, first.token, first.checks)).rejects.toThrow();
  const incomplete = await review(dir);
  expect(incomplete.errors.join()).toContain('Confirm author');
  await expect(approve(dir, incomplete.token, incomplete.checks)).rejects.toThrow();
});

it('exports only reviewed files, repeats unchanged and preserves the last good copy on tampering', async () => {
  const {dir, photo, file} = await fixture();
  const first = await review(dir);
  await expect(exportRelease(dir)).rejects.toThrow(/approv/i);
  await approve(dir, first.token, first.checks);
  const bundle = await exportRelease(dir);
  expect(await exportRelease(dir)).toEqual(bundle);
  const manifest = await readFile(join(bundle,'release.json'),'utf8');
  expect(manifest).not.toContain('Private plan');
  expect(await readdir(bundle)).toHaveLength(4);
  expect(await readFile(join(bundle, 'tile-v001.litematic'))).toEqual(await readFile(file));
  await writeFile(photo,'changed');
  await expect(exportRelease(dir)).rejects.toThrow();
  expect(await readFile(join(bundle,'release.json'),'utf8')).toEqual(manifest);
});

it('retains identity across a photo correction, new result and later geometry change', async () => {
  const {dir,source,photo,writing,save} = await fixture();
  const first = await review(dir);
  await approve(dir, first.token, first.checks);
  await writeFile(photo,encode({width:1,height:1,channels:4,data:new Uint8Array([120,1,9,255])}));
  const {candidates,token} = await galleryState(source);
  await saveGallery(source,{token,landscape:'lakeside',photos:[{...candidates[0]!,id:'hero',alt:'Reframed tile'}]});
  const correction = await review(dir);
  expect(correction.approved).toBe(false);
  expect(correction.manifest.revision).toBe(2);
  expect(correction.manifest.schematic).toEqual(first.manifest.schematic);
  expect(correction.changes.join()).toContain('hero');
  expect(correction.manifest.assets.hero!.sha256).not.toEqual(first.manifest.assets.hero!.sha256);
  await approve(dir,correction.token,correction.checks);
  writing.evidence.claims.push({kind:'gameplay',source:'Test log',claim:'Walked across the floor'});
  await save();
  const result = await review(dir);
  expect(result.approved).toBe(false);
  expect(result.changes.join()).toContain('Evidence');
  expect(result.manifest.revision).toBe(3);
  await writeFile(join(dir,'tile_v002.litematic'),litematic([{name:'longer',position:[0,0,0],size:[2,1,1],
    table:[{name:'minecraft:air'},{name:'minecraft:stone'}],cells:[1,1]}],{name:'Tile v002'}));
  expect((await review(dir)).token).toBe(result.token);
  await pinSource(dir,2,'26.3',source.jar);
  const updated = await review(dir);
  expect(updated.changes.join()).toMatch(/geometry/);
  expect(updated.errors.join()).toMatch(/photos/);
  expect(updated.manifest.summary).toEqual(writing.page.summary);
  expect(updated.manifest.items.stone?.quantity).toEqual(2);
  expect(updated.manifest.revision).toBe(3);
  expect((await openSource(dir)).draft.revision).toBe(3);
}, 30000);

it('allows an existing draft to pass review with a known item and no sourcing decision', async () => {
  const {dir,source} = await fixture(2);
  const first = await review(dir);
  await correct(source,first.editToken,'materials',{...first.options,bases:[]});
  const ready = await review(dir);
  expect(ready.errors).toEqual([]);
  expect(ready.options.bases).toEqual([]);
  expect(ready.report.automaticBases).toEqual(['stone']);
  expect(ready.manifest.items.stone).toMatchObject({quantity:8,recipe:null,display:{name:'Stone'}});
  expect(ready.raw).toEqual({stone:8});
  await approve(dir,ready.token,ready.checks);
  expect((await review(dir)).approved).toBe(true);
});

it('blocks private paths in player copy and rejects malformed edits before replacing good work', async () => {
  const {dir,source,writing,save} = await fixture();
  const {editToken} = await review(dir);
  await expect(correct(source, editToken, 'writing', {...writing,page:{...writing.page,credits:null}})).rejects.toThrow();
  expect((await review(dir)).manifest.credits).toEqual(writing.page.credits);
  writing.page.summary = 'See C:/Users/editor/Workspace/builds/tile/brief.md';
  await save();
  expect((await review(dir)).errors.join()).toMatch(/private/i);
});

it('rechecks named evidence files and keeps approval valid when the whole Build moves', async () => {
  const {dir,writing,save} = await fixture();
  const log = join(dir,'trial.txt');
  await writeFile(log,'Pass');
  Object.assign(writing.evidence.claims[0]!, {file:'trial.txt'});
  await save();
  const first = await review(dir);
  await approve(dir,first.token,first.checks);
  const moved = join(dir,'..','moved','tile');
  await mkdir(join(dir,'..','moved'));
  await rename(dir,moved);
  expect((await review(moved)).approved).toBe(true);
  await writeFile(join(moved,'trial.txt'),'Fail');
  expect((await review(moved)).approved).toBe(false);
  await expect(exportRelease(moved)).rejects.toThrow(/approval/);
});

it('blocks local paths in selected image descriptions', async () => {
  const {dir,source} = await fixture();
  const state = await galleryState(source);
  state.photos[0]!.alt = 'See /home/editor/Workspace/builds/tile/refs/front.png';
  await saveGallery(source,state);
  expect((await review(dir)).errors.join()).toMatch(/private/i);
});
