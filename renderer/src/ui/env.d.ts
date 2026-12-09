import type { TuffkitApi } from '../preload/api';

declare global {
  interface Window {
    /** Set by the preload script. */
    readonly tuffkit: TuffkitApi;
  }
}
