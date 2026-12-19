# Choosing the Release gallery

**Release** starts with a cover, approach, overview and low angle. Kit reuses a single unambiguous set of standard Studio exports for the selected Version and landscape. Otherwise it picks a landscape from the block palette and shoots the four views with matching preset lighting. Review the images and descriptions before approval.

In **Gallery**, choose a landscape and light, then **Shoot four photos** to replace the selection. **Match each view** uses each preset's lighting. The original PNGs remain available in Studio. To customize individual views, open Studio, export PNGs for the pinned Version and reopen Release. Keep Studio's filename and folder layout.

1. Choose one landscape and compare the thumbnails, full export names and hash prefixes. Check that the scene actually matches. A custom terrain and a built-in landscape can share a name.
2. Add the exact exports you want. Name each new photo with a stable ID such as `entrance` and write descriptive alt text. IDs start with a lowercase letter and use lowercase letters, digits and single hyphens. The first photo is the cover. Move photos to change the order.
3. **Save gallery** keeps this selection in the Build's private `release/gallery.json`. You can save an incomplete selection while drafting. A Release needs at least one photo and every photo needs alt text.
4. Use **Replace** to correct a photo. Choose the new export even if you edited the same PNG in place. Recheck its alt text, cover framing, captions and any marker targets before approval. Changing the landscape requires replacing or removing photos from the previous one. Removing a photo from the gallery leaves the PNG on disk.

Only chosen PNGs leave the Build. The Release uses the original PNG bytes as `photo-<id>.png`. Web prepares display sizes. Illustrations have separate IDs and never enter the Gallery.

## Preparing a selection from the Build folder

The Node 24 example below runs from `renderer/`. Supply the Build directory in `BUILD`, and use the exact file leaf from the candidate list. Review each thumbnail or open the source PNGs in `exports/<version>/` before choosing. A saved camera, a shot name alone or the latest numbered collision cannot identify the intended bytes.

```js
import { openSource } from './src/node/publication/source.ts';
import { galleryState, saveGallery, readGallery } from './src/node/publication/gallery.ts';

const source = await openSource(process.env.BUILD);
const state = await galleryState(source);
console.table(state.candidates);
const selected = state.candidates.find(c => c.file === 'v002_house_lakeside_standard_hero_02.png');
if (!selected) throw Error('Choose the exact export from this Version.');
const photos = [...state.photos, { ...selected, id: 'entrance', alt: 'The oak entrance beside the lake' }];
await saveGallery(source, { token: state.token, landscape: selected.landscape, photos });
console.log(await readGallery(source));
```

The token detects a stale edit after a change of selection or Version. Read the current selection again and merge your edits before retrying. Each private row pins the filename, SHA-256, stable ID and alt text. To replace one row, keep its ID, set its file and digest from the new candidate, and review its alt text and references. Keep unrelated rows in order. Review reports missing, changed or incompatible sources. Restore the exact original or choose a replacement. The public landscape slug prefixes a numeric terrain name with `terrain-` to meet format 1.
