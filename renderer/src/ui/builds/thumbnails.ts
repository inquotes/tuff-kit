/**
 * Small pictures of Versions for the Build list and the Versions table. Where they come from is
 * behind this interface; `NO_THUMBNAILS` gives none (every Version gets the quiet placeholder).
 */

import type { PictureRead, WorkspaceBuild, WorkspaceVersion } from '../../preload/api.ts';

export interface Thumbnails {
  /** A URL for the Version's picture now, or undefined (a placeholder is shown). May start fetching one. */
  url(build: WorkspaceBuild, version: WorkspaceVersion): string | undefined;
  /** Called when a picture arrived. */
  subscribe(listener: () => void): void;
  /** Nothing is being fetched. */
  idle(): boolean;
}

export const NO_THUMBNAILS: Thumbnails = {
  url: () => undefined,
  subscribe: () => undefined,
  idle: () => true,
};

/** Where `ipcThumbnails` gets pictures: `api.readThumbnail`. */
export interface ThumbnailSource {
  readThumbnail(build: string, version: number): Promise<PictureRead>;
}

/**
 * Thumbnails rendered in the background by the main process and cached there. A Version's picture
 * is asked for the first time it is drawn and kept as a Blob URL; a rewritten Version (another
 * `modified`) asks again. A failure leaves the placeholder; it is not asked for again.
 *
 * `idle()` is always true: a first Render can take seconds per Version, and nothing waits on it.
 */
export function ipcThumbnails(source: ThumbnailSource, createUrl: (blob: Blob) => string = (b) => URL.createObjectURL(b), revokeUrl: (url: string) => void = (u) => URL.revokeObjectURL(u)): Thumbnails {
  type Entry = { readonly modified: number; url?: string };
  const entries = new Map<string, Entry>();
  const listeners: (() => void)[] = [];
  return {
    url(build, version) {
      const id = `${build.name}/${version.number}`;
      const known = entries.get(id);
      if (known !== undefined && known.modified === version.modified) return known.url;
      if (known?.url !== undefined) revokeUrl(known.url);
      const entry: Entry = { modified: version.modified };
      entries.set(id, entry);
      void source
        .readThumbnail(build.name, version.number)
        .catch((e: unknown) => ({ ok: false, message: String(e) }) as const)
        .then((read) => {
          if (!read.ok || entries.get(id) !== entry) return;
          entry.url = createUrl(new Blob([read.bytes as Uint8Array<ArrayBuffer>], { type: read.type }));
          for (const listener of listeners) listener();
        });
      return undefined;
    },
    subscribe(listener) {
      listeners.push(listener);
    },
    idle: () => true,
  };
}
