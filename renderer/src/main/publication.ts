import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { clipboard, dialog, nativeImage, shell, type OpenDialogOptions } from 'electron';
import type { PublicationAction, PublicationResult, VersionRef } from '../preload/api.ts';
import { galleryState, saveGallery } from '../node/publication/gallery.ts';
import { publicationPrompt } from '../node/publication/guidance.ts';
import { approve, correct, exportRelease, inputs, review } from '../node/publication/review.ts';
import { suggestMaterials } from '../node/publication/materials/index.ts';
import { openSource, readDraft } from '../node/publication/source.ts';
import type { WorkspaceService } from './workspaceService.ts';
import { ClientNeeded, prepareDraft, prepareExplore, prepareGallery, startDraft } from '../node/publication/prepare.ts';
import { releasePlan, releaseShoot } from './releaseShoot.ts';
import { releaseCredit, releaseKey, releaseSettings } from './releaseSettings.ts';
import { openAI, type Editor } from '../node/publication/openai.ts';
import { aiFailure, applyProposal, firstPass, propose, type Proposal } from '../node/publication/editor.ts';

const preparing = new Set<string>();
const proposals = new Map<string,{id:string;proposal:Proposal}>();
const settings = () => releaseSettings({kind:'status'}).catch(() => ({configured:false,automatic:false}));
function cost(editor:Editor) {
  return editor.usage.input ? ' Estimated API cost $' + editor.usage.usd.toFixed(4) + '.' : '';
}

function preview(bytes:Buffer) {
  const image = nativeImage.createFromBuffer(bytes);
  const {width,height} = image.getSize();
  const ratio = Math.min(1,768/Math.max(width,height));
  return image.resize({width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio))}).toDataURL();
}

function thumbnail(bytes: Buffer, width: number) {
  const image = nativeImage.createFromBuffer(bytes);
  return (image.getSize().width > width ? image.resize({width}) : image).toDataURL();
}

export async function publication(
  service: WorkspaceService, ref: VersionRef, action: PublicationAction,
  pick: (options: OpenDialogOptions) => Promise<string[]>,
  clientJar?: string,
): Promise<PublicationResult> {
  const found = await service.versionFile(ref.build, ref.number);
  if (!found.ok) throw Error(found.message);
  const dir = dirname(found.file);
  const prior = await readDraft(dir);
  if (action.kind === 'status') return {draft:prior,ai:await settings()};
  let message: string | undefined;
  if (preparing.has(dir)) throw Error('Kit is still preparing this Build. Reopen Release in a moment.');
  if (action.kind === 'prepare') {
    proposals.delete(dir);
    preparing.add(dir);
    try {
      const jar = action.chooseJar ? (await pick({
        title:'Choose the matching Java client',properties:['openFile'],filters:[{name:'Client',extensions:['jar']}],
      }))[0] : undefined;
      if (action.chooseJar && !jar) return {canceled:true};
      const source = await startDraft(found.file,ref.number,{client:clientJar,selected:jar,switchFrom:action.switchFrom});
      const credit = await releaseCredit().catch(() => undefined);
      const automatic = !prior && (await settings()).automatic;
      const key = automatic ? await releaseKey(true).catch(() => undefined) : undefined;
      if (key) {
        const editor = openAI(key);
        const result = await firstPass(source,editor,preview,releaseShoot,plan => releasePlan(source,plan),credit);
        message = (result ?? '') + cost(editor);
      } else {
        message = await prepareDraft(source,releaseShoot,plan => releasePlan(source,plan),undefined,credit);
        if (automatic) message = 'Could not unlock your OpenAI key. Check Settings. ' + (message ?? '');
      }
    } catch (error) {
      if (error instanceof ClientNeeded) return {clientNeeded:error.requirement,message:error.message};
      throw error;
    } finally { preparing.delete(dir); }
  } else if (prior?.number !== ref.number) throw Error('This Version is not pinned. Reopen its Release.');
  switch (action.kind) {
    case 'interiors': {
      preparing.add(dir);
      try {
        const source=await openSource(dir);
        message=await prepareExplore(source,plan=>releasePlan(source,plan),action.token);
      } finally { preparing.delete(dir); }
      break;
    }
    case 'planAI':
    case 'ai': {
      preparing.add(dir);
      try {
        const key = await releaseKey(false).catch(() => undefined);
        if (!key) return {message:'Save your OpenAI key in Settings first.'};
        const editor = openAI(key);
        try {
          const source = await openSource(dir);
          const proposal = await propose(source,editor,preview,action.token,
            action.kind==='planAI' ? {render:plan=>releasePlan(source,plan)} : undefined);
          const {art,...edits}=proposal;
          const views=art && Object.fromEntries(Object.entries(art.selected).map(([id,{png,plan}])=>
            [id,{image:thumbnail(Buffer.from(png),1200),alt:plan.alt}]));
          const id = randomUUID();
          proposals.set(dir,{id,proposal});
          return {proposal:{...edits,views,token:id},message:'Preview only. Review the suggested changes before applying.' + cost(editor)};
        } catch (e) {
          return {message:aiFailure(e) + cost(editor)};
        }
      } finally { preparing.delete(dir); }
    }
    case 'discardAI':
      if (proposals.get(dir)?.id===action.token) proposals.delete(dir);
      return {};
    case 'applyAI': {
      const previewed = proposals.get(dir);
      if (!previewed || previewed.id !== action.token) throw Error('Preview expired. Recheck the draft.');
      preparing.add(dir);
      try {
        await applyProposal(dir,previewed.proposal);
        proposals.delete(dir);
        message = 'AI changes applied. Review the updated draft.';
      } finally { preparing.delete(dir); }
      break;
    }
    case 'folder': {
      const message = await shell.openPath(join(dir,'release'));
      if (message) throw Error(message);
      return {};
    }
    case 'prompt':
      clipboard.writeText(publicationPrompt(await openSource(dir)));
      return {message:'Paste the prompt into your coding agent in tuff-kit. Choose Recheck when it finishes.'};
    case 'shoot':
      preparing.add(dir);
      try { await prepareGallery(await openSource(dir),releaseShoot,action.scene,action.token); }
      finally { preparing.delete(dir); }
      break;
    case 'gallery':
      return {gallery:await galleryState(await openSource(dir), bytes => thumbnail(bytes,300))};
    case 'photos':
      await saveGallery(await openSource(dir),action.edits);
      break;
    case 'suggestMaterials': {
      const source = await openSource(dir);
      const {options} = await inputs(source);
      await correct(source,action.token,'materials',await suggestMaterials(source,options));
      break;
    }
    case 'correct': {
      const source = await openSource(dir);
      await correct(source,action.token,action.field,action.value);
      if (action.field === 'writing') {
        preparing.add(dir);
        try { message = await prepareExplore(source,plan => releasePlan(source,plan)); }
        finally { preparing.delete(dir); }
      }
      break;
    }
    case 'approve': {
      const answer = await dialog.showMessageBox({
        type:'question', buttons:['Keep editing','Approve Release'], defaultId:0, cancelId:0,
        message:'Approve this exact revision of ' + ref.build + ' ' + prior!.schematic.version + '?',
        detail:'This records your review locally. Export is a separate step.',
      });
      if (answer.response !== 1) return {message:'Approval canceled.'};
      await approve(dir,action.token,action.checked);
      break;
    }
    case 'export':
      return {message:'Validated Release saved to ' + await exportRelease(dir)};
  }
  const images: Record<string,string> = {};
  const showImage = (file:string,bytes:Buffer) => { images[file] = thumbnail(bytes,1200); };
  const result = await review(dir,showImage,showImage);
  return {draft:await readDraft(dir),review:result,images,message,ai:await settings()};
}
