/** The About box: name and version, the Target version and its client jar, the disclaimer, licences. */

import type { TuffkitApi } from '../preload/api.ts';
import { h } from './dom.ts';
import type { Modal } from './modal.ts';

const DISCLAIMER = 'NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.';

const ORIGINS: Record<string, string> = {
  flag: 'given with --client-jar',
  launcher: 'from the Minecraft launcher',
  cache: 'from tuff-kit’s cache',
  download: 'downloaded from Mojang',
};

export async function showAbout(api: TuffkitApi, modal: Modal): Promise<void> {
  let info;
  try {
    info = await api.appInfo();
  } catch (error) {
    modal.message('About tuff-kit', error instanceof Error ? error.message : String(error));
    return;
  }
  const jar =
    info.jar === undefined
      ? h('dd', { class: 'error' }, info.jarProblem ?? 'Not found')
      : h('dd', {}, h('code', { class: 'path' }, info.jar.path), h('span', { class: 'dim' }, ` (${ORIGINS[info.jar.origin] ?? info.jar.origin})`));
  modal.open({
    title: 'About tuff-kit',
    className: 'about',
    body: [
      h('p', { class: 'about-name' }, h('strong', {}, info.name), ` ${info.version}`),
      h('p', {}, 'Opens a Litematica Schematic and draws it the way Minecraft does.'),
      h(
        'dl',
        { class: 'props' },
        h('dt', {}, 'Target version'),
        h('dd', {}, `Minecraft ${info.targetVersion}`),
        h('dt', {}, 'Client jar'),
        jar,
        h('dt', {}, 'Views folder'),
        h('dd', {}, h('code', { class: 'path' }, info.viewsDir)),
      ),
      h('p', { class: 'disclaimer' }, DISCLAIMER),
      h('p', {}, 'tuff-kit is free software under the MIT license. Minecraft’s own textures and models are read from your copy of the game and are not part of tuff-kit.'),
      h('details', { class: 'notices' }, h('summary', {}, 'Third-party notices'), h('pre', {}, info.notices.trim())),
    ],
    buttons: [{ label: 'Close', primary: true }],
  });
}
