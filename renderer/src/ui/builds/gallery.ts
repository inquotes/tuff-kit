import type { GalleryEdits, GalleryState } from '../../node/publication/gallery.ts';
import { h } from '../dom.ts';
import './gallery.css';

/** Keep the selected digest until the editor explicitly chooses another export, even for the same filename. */
export function galleryEditor(state: GalleryState, save: (edits: GalleryEdits) => Promise<void>): HTMLElement {
  const { candidates, token } = state;
  const photos = state.photos.map(photo => ({ ...photo }));
  const saved = new Set(photos);
  let replacing: typeof photos[number] | undefined;
  const locations = new Set(candidates.map(c => c.landscape));
  if (state.landscape) locations.add(state.landscape);
  const landscape = h('select', { 'aria-label': 'Gallery landscape' },
    ...[...locations].map(name => h('option', { value: name, selected: name === state.landscape }, name)));
  const rows = h('div');
  const picker = h('div', { class: 'gallery-picker' });
  const message = h('span', { role: 'status' });
  const submit = h('button', { type: 'button', disabled: true }, 'Save gallery');
  const root = h('fieldset', { class: 'release-gallery' },
    h('div', { class: 'gallery-bar' }, h('label', {}, 'Landscape ', landscape), h('span', { class: 'spacer' }), message, submit),
    ...state.errors.map(error => h('div', { class: 'gallery-warning' }, error)),
    rows, picker);

  function dirty() {
    root.dataset['dirty'] = 'true';
    submit.disabled = false;
    message.textContent = 'Unsaved changes';
  }
  function action(label: string, run: () => void, disabled = false) {
    const button = h('button', { type: 'button', disabled }, label);
    button.onclick = () => { run(); draw(); };
    return button;
  }
  function draw() {
    const choices = candidates.filter(c => c.landscape === landscape.value);
    rows.replaceChildren();
    for (const [index, photo] of photos.entries()) {
      const match = choices.find(c => c.file === photo.file && c.sha256 === photo.sha256);
      const id = h('input', { value: photo.id, 'aria-label': 'Photo ID', placeholder: 'Photo ID', readonly: saved.has(photo) });
      const alt = h('input', { value: photo.alt, 'aria-label': 'Alt text', placeholder: 'Describe the photo for a screen reader' });
      id.oninput = () => { photo.id = id.value; dirty(); };
      alt.oninput = () => { photo.alt = alt.value; dirty(); };
      const move = (by: number) => {
        photos.splice(index, 1);
        photos.splice(index + by, 0, photo);
        dirty();
      };
      const active = replacing === photo;
      rows.append(h('div', { class: 'gallery-row', 'data-active': String(active) },
        match?.preview ? h('img', { src: match.preview, alt: photo.alt }) : undefined,
        h('div', { class: 'gallery-fields' },
          h('div', { class: 'gallery-bar' },
            h('b', {}, index === 0 ? 'Cover' : String(index + 1)), h('label', {}, 'ID ', id),
            action('Move up', () => move(-1), index === 0),
            action('Move down', () => move(1), index === photos.length - 1),
            action(active ? 'Cancel' : 'Replace', () => {
              replacing = active ? undefined : photo;
              if (replacing) picker.scrollIntoView({ block: 'nearest' });
            }),
            action('Remove', () => { if (active) replacing = undefined; photos.splice(index, 1); dirty(); })),
          h('code', { title: photo.sha256 }, photo.file + ' · ' + photo.sha256.slice(0, 10)),
          !match && h('span', { class: 'gallery-warning' }, 'Missing, changed or from another landscape. Replace or remove this photo.'),
          h('label', {}, 'Alt text ', alt))));
    }
    const grid = h('div', { class: 'gallery-grid' });
    picker.replaceChildren(h('b', {}, replacing ? 'Choose a replacement for ' + replacing.id : 'Add a Studio export'), grid);
    if (!choices.length) grid.append('Export a photo in Studio for this Version, then reopen the Release.');
    for (const candidate of choices) {
      const { preview, file, sha256 } = candidate;
      const used = photos.some(p => p.file === file && p.sha256 === sha256);
      const button = action(used ? 'Selected' : replacing ? 'Use this photo' : 'Add', () => {
        if (replacing) {
          replacing.file = file;
          replacing.sha256 = sha256;
          replacing = undefined;
        } else {
          let n = 1;
          while (photos.some(p => p.id === 'photo-' + n)) n++;
          photos.push({ id: 'photo-' + n, file, sha256, alt: '' });
        }
        dirty();
      }, used);
      button.title = sha256;
      button.prepend(...(preview ? [h('img', { src: preview, alt: '' })] : []), h('code', {}, file + ' · ' + sha256.slice(0, 10)));
      grid.append(button);
    }
  }
  landscape.onchange = () => { dirty(); draw(); };
  submit.onclick = async () => {
    root.disabled = true;
    message.textContent = 'Saving…';
    try {
      await save({ token, landscape: landscape.value, photos });
      root.dataset['dirty'] = 'false';
      message.textContent = 'Saved';
    } catch (e) {
      root.disabled = false;
      message.textContent = (e as Error).message;
    }
  };
  draw();
  return root;
}
