import type { TuffkitApi } from '../preload/api.ts';

declare global {
  interface Window {
    /** Set by the preload script. */
    readonly tuffkit: TuffkitApi;
  }
}
