/**
 * The NBT writer used to live here as test support; it is now `write.ts` and
 * `tagged.ts`. Kept so existing tests and scripts/gallery.ts import unchanged.
 */
export { nbt, type Tagged } from './tagged.ts';
export { writeNbt } from './write.ts';
