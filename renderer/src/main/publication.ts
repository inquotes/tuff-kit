import { dirname, join } from 'node:path';
import { clipboard, dialog, nativeImage, shell, type OpenDialogOptions } from 'electron';
import type { PublicationAction, PublicationResult, VersionRef } from '../preload/api.ts';
import { galleryState, saveGallery } from '../node/publication/gallery.ts';
import { publicationPrompt } from '../node/publication/guidance.ts';
import { approve, correct, exportRelease, review } from '../node/publication/review.ts';
import { openSource, pinSource, readDraft } from '../node/publication/source.ts';
import type { WorkspaceService } from './workspaceService.ts';

function thumbnail(bytes: Buffer, width: number) {
  const image = nativeImage.createFromBuffer(bytes);
  return (image.getSize().width > width ? image.resize({width}) : image).toDataURL();
}

export async function publication(
  service: WorkspaceService, ref: VersionRef, action: PublicationAction,
  pick: (options: OpenDialogOptions) => Promise<string[]>,
): Promise<PublicationResult> {
  const found = await service.versionFile(ref.build, ref.number);
  if (!found.ok) throw Error(found.message);
  const dir = dirname(found.file);
  const prior = await readDraft(dir);
  if (action.kind === 'status') return {draft:prior};
  if (action.kind === 'pin') {
    const jar = action.chooseJar
      ? (await pick({title:'Choose the matching Java client',properties:['openFile'],filters:[{name:'Client',extensions:['jar']}]}))[0]
      : prior?.schematic.java === action.java ? prior.jar : undefined;
    if (action.chooseJar && !jar) return {message:'Selection canceled.'};
    await pinSource(dir,ref.number,action.java,jar,action.id);
  } else if (prior?.number !== ref.number) throw Error('This Version is not pinned. Reopen its Release.');
  switch (action.kind) {
    case 'folder': {
      const message = await shell.openPath(join(dir,'release'));
      if (message) throw Error(message);
      return {};
    }
    case 'prompt':
      clipboard.writeText(publicationPrompt(await openSource(dir)));
      return {message:'Publication prompt copied.'};
    case 'gallery':
      return {gallery:await galleryState(await openSource(dir), bytes => thumbnail(bytes,300))};
    case 'photos':
      await saveGallery(await openSource(dir),action.edits);
      break;
    case 'correct':
      await correct(await openSource(dir),action.token,action.field,action.value);
      break;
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
  const result = await review(dir, (file,bytes) => { images[file] = thumbnail(bytes,1200); });
  return {draft:await readDraft(dir),review:result,images};
}
