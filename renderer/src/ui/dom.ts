/** The window's fixed elements, looked up once from index.html. */
export interface Elements {
  readonly app: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly viewport: HTMLElement;
  readonly openButton: HTMLButtonElement;
  readonly projectionGroup: HTMLElement;
  readonly flyButton: HTMLButtonElement;
  readonly flight: HTMLElement;
  readonly flightSpeed: HTMLElement;
  readonly viewsGroup: HTMLElement;
  readonly panelButton: HTMLButtonElement;
  readonly busy: HTMLElement;
  readonly notice: HTMLElement;
  readonly noticeText: HTMLElement;
  readonly noticeClose: HTMLButtonElement;
  readonly statusName: HTMLElement;
  readonly statusSize: HTMLElement;
  readonly statusBlocks: HTMLElement;
  readonly statusWarnings: HTMLButtonElement;
  readonly statusGameFiles: HTMLElement;
  readonly viewsMenuButton: HTMLButtonElement;
  readonly viewsMenu: HTMLElement;
  readonly invisibleButton: HTMLButtonElement;
  readonly saveImageButton: HTMLButtonElement;
  readonly aboutButton: HTMLButtonElement;
  readonly layerBadge: HTMLElement;
  readonly sectionBlock: HTMLElement;
  readonly sectionLayers: HTMLElement;
  readonly sectionRegions: HTMLElement;
  readonly sectionWarnings: HTMLElement;
  readonly detailsBlock: HTMLDetailsElement;
  readonly detailsWarnings: HTMLDetailsElement;
  readonly warningsCount: HTMLElement;
  readonly modal: HTMLDialogElement;
}

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`index.html has no #${id}`);
  return element;
}

export function findElements(): Elements {
  return {
    app: byId('app', HTMLElement),
    canvas: byId('canvas', HTMLCanvasElement),
    viewport: byId('viewport', HTMLElement),
    openButton: byId('open-button', HTMLButtonElement),
    projectionGroup: byId('projection', HTMLElement),
    flyButton: byId('fly-button', HTMLButtonElement),
    flight: byId('flight', HTMLElement),
    flightSpeed: byId('flight-speed', HTMLElement),
    viewsGroup: byId('views', HTMLElement),
    panelButton: byId('panel-button', HTMLButtonElement),
    busy: byId('busy', HTMLElement),
    notice: byId('notice', HTMLElement),
    noticeText: byId('notice-text', HTMLElement),
    noticeClose: byId('notice-close', HTMLButtonElement),
    statusName: byId('status-name', HTMLElement),
    statusSize: byId('status-size', HTMLElement),
    statusBlocks: byId('status-blocks', HTMLElement),
    statusWarnings: byId('status-warnings', HTMLButtonElement),
    statusGameFiles: byId('status-game-files', HTMLElement),
    viewsMenuButton: byId('views-menu-button', HTMLButtonElement),
    viewsMenu: byId('views-menu', HTMLElement),
    invisibleButton: byId('invisible-button', HTMLButtonElement),
    saveImageButton: byId('save-image-button', HTMLButtonElement),
    aboutButton: byId('about-button', HTMLButtonElement),
    layerBadge: byId('layer-badge', HTMLElement),
    sectionBlock: byId('section-block', HTMLElement),
    sectionLayers: byId('section-layers', HTMLElement),
    sectionRegions: byId('section-regions', HTMLElement),
    sectionWarnings: byId('section-warnings', HTMLElement),
    detailsBlock: byId('details-block', HTMLDetailsElement),
    detailsWarnings: byId('details-warnings', HTMLDetailsElement),
    warningsCount: byId('warnings-count', HTMLElement),
    modal: byId('modal', HTMLDialogElement),
  };
}

/** `h('div', {class: 'x'}, child, 'text')`: a small element builder (text is never parsed as HTML). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | boolean | undefined> = {},
  ...children: (Node | string | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === false) continue;
    if (value === true) element.setAttribute(name, '');
    else element.setAttribute(name, value);
  }
  for (const child of children) if (child !== undefined && child !== false) element.append(child);
  return element;
}
