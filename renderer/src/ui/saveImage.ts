/**
 * Save image: a small dialog for the size and background, a preview, then the native save dialog.
 *
 * Framing: "As on screen" keeps the camera exactly where it is and widens the field of view along
 * whichever side the image's shape is longer than the viewport's, so everything visible on screen
 * is in the image (nothing cropped; a taller image shows more above and below). "Fit the build"
 * frames the whole build for the image's own shape from the current direction.
 */

import type { TuffkitApi } from '../preload/api.ts';
import { defaultPhoto, photoExport, photoFileName } from '../core/photo.ts';
import { parseVersionFileName } from '../core/workspace/names.ts';
import type { View, Viewer } from '../scene/index.ts';
import { defaultTilt } from '../scene/photograph.ts';
import type { BuiltContent } from './content/buildContent.ts';
import { h } from './dom.ts';
import type { Modal } from './modal.ts';
import { loadSetting, saveSetting } from './settings.ts';

const MAX_SIDE = 8192;
const PREVIEW_BOX = { width: 300, height: 190 };

export interface ImageSettings {
  readonly width: number;
  readonly height: number;
  readonly transparent: boolean;
  readonly framing: 'screen' | 'fit' | 'meadow';
  readonly pitch?: number;
}

const DEFAULTS: ImageSettings = { width: 1920, height: 1080, transparent: false, framing: 'screen' };

function isImageSettings(value: unknown): value is ImageSettings {
  const v = value as Partial<ImageSettings> | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    validSide(v.width) &&
    validSide(v.height) &&
    typeof v.transparent === 'boolean' &&
    (v.framing === 'screen' || v.framing === 'fit')
  );
}

function validSide(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_SIDE;
}

/** The preview's size: the image's shape, fitted inside the preview box. */
export function previewSize(width: number, height: number, box = PREVIEW_BOX): { width: number; height: number } {
  const scale = Math.min(box.width / width, box.height / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export interface SaveImageHost {
  readonly viewer: Viewer;
  content(): BuiltContent | undefined;
  source(): string | undefined;
  /** Base of the suggested file name (the Schematic's name). */
  fileBase(): string;
  /** The current camera as a View with zoom and pan removed (for "Fit the build"). */
  fittedView(): View | undefined;
  /** Shows a short message after saving. */
  saved(path: string): void;
}

export class SaveImageDialog {
  private previewUrl: string | undefined;
  private previewTimer: number | undefined;
  /** Counts preview renders still to come, so the harness can wait for them. */
  pendingPreviews = 0;

  constructor(
    private readonly api: TuffkitApi,
    private readonly modal: Modal,
    private readonly host: SaveImageHost,
  ) {}

  open(): void {
    const viewer = this.host.viewer;
    const content = this.host.content();
    if (!viewer.hasContent || !content) {
      this.modal.message('Save image', 'Open a Schematic first.');
      return;
    }
    const last = loadSetting('saveImage', DEFAULTS, isImageSettings);
    const windowSize = { width: Math.round(viewer.canvas.clientWidth), height: Math.round(viewer.canvas.clientHeight) };
    const presets: { label: string; width: number; height: number }[] = [
      { label: 'Pinterest 2:3', width: 1000, height: 1500 },
      { label: 'Window', ...windowSize },
      { label: 'Full HD', width: 1920, height: 1080 },
      { label: 'Square', width: 1080, height: 1080 },
      { label: '4K', width: 3840, height: 2160 },
    ];
    const scene = h(
      'select', { 'aria-label': 'Scene' },
      h('option', { value: 'viewer' }, 'Current view'),
      h('option', { value: 'meadow' }, 'Flower meadow · Golden hour'),
    );

    const width = h('input', { type: 'number', min: '1', max: String(MAX_SIDE), step: '1', value: String(last.width), 'aria-label': 'Width in pixels' });
    const height = h('input', { type: 'number', min: '1', max: String(MAX_SIDE), step: '1', value: String(last.height), 'aria-label': 'Height in pixels' });
    const preset = h(
      'select',
      { 'aria-label': 'Size' },
      h('option', { value: '' }, 'Custom'),
      ...presets.map((p, i) => h('option', { value: String(i) }, `${p.label} — ${p.width} × ${p.height}`)),
    );
    const transparent = h('input', { type: 'checkbox' });
    transparent.checked = last.transparent;
    const framingScreen = h('input', { type: 'radio', name: 'framing', value: 'screen' });
    const framingFit = h('input', { type: 'radio', name: 'framing', value: 'fit' });
    (last.framing === 'fit' ? framingFit : framingScreen).checked = true;
    const preview = h('img', { class: 'preview', alt: 'Preview of the image' });
    const previewFrame = h('div', { class: 'preview-frame' }, preview);
    const error = h('p', { class: 'field-error', role: 'alert' });
    const note = h('p', { class: 'note' });
    const automatic = defaultTilt(content.volume.size);
    const tilt = h('input', { type: 'range', min: '2', max: '28', step: '1', value: String(automatic), 'aria-label': 'Camera tilt' });
    const degrees = h('output');
    const reset = h('button', { type: 'button', title: 'Restore the automatic camera tilt' }, 'Auto');
    const angles = h('div', { class: 'field-row meadow-angle' }, h('span', { class: 'field-label' }, 'Tilt'), tilt, degrees, reset);

    const form = h(
      'div',
      { class: 'image-form' },
      h('div', { class: 'field-row' }, h('span', { class: 'field-label' }, 'Size'), width, h('span', {}, '×'), height, h('span', { class: 'unit' }, 'px')),
      h('div', { class: 'field-row' }, h('span', { class: 'field-label' }, 'Preset'), preset),
      h(
        'div',
        { class: 'field-row' },
        h('span', { class: 'field-label' }, 'Framing'),
        h('label', { class: 'check' }, framingScreen, 'As on screen'),
        h('label', { class: 'check' }, framingFit, 'Fit the build'),
      ),
      h('div', { class: 'field-row' }, h('span', { class: 'field-label' }), h('label', { class: 'check' }, transparent, 'Transparent background')),
    );

    const read = (): ImageSettings | undefined => {
      if (scene.value === 'meadow') return { width: 1000, height: 1500, transparent: false, framing: 'meadow', pitch: tilt.valueAsNumber };
      const w = Number(width.value);
      const hgt = Number(height.value);
      if (!validSide(w) || !validSide(hgt)) return undefined;
      return { width: w, height: hgt, transparent: transparent.checked, framing: framingFit.checked ? 'fit' : 'screen' };
    };
    const syncPreset = (): void => {
      const i = presets.findIndex((p) => String(p.width) === width.value && String(p.height) === height.value);
      preset.value = i < 0 ? '' : String(i);
    };
    const update = (): void => {
      const meadow = scene.value === 'meadow';
      previewFrame.classList.toggle('meadow', meadow);
      form.classList.toggle('meadow', meadow);
      angles.hidden = !meadow;
      degrees.value = tilt.value + '°';
      tilt.setAttribute('aria-valuetext', tilt.value + ' degrees down');
      reset.disabled = tilt.valueAsNumber === automatic;
      const settings = read();
      error.textContent = settings === undefined ? `Width and height must be whole numbers from 1 to ${MAX_SIDE}.` : '';
      syncPreset();
      if (settings === undefined) return;
      const aspect = settings.width / settings.height;
      const screen = windowSize.width / Math.max(1, windowSize.height);
      if (meadow) note.textContent = 'Pinterest · 1000 × 1500 px. Lower the tilt to see more of the front, or raise it to see more of the roof.';
      else if (settings.framing === 'fit') note.textContent = 'The whole build, framed for this shape, from the current direction.';
      else if (Math.abs(aspect - screen) < 0.01) note.textContent = 'Exactly what the viewport shows.';
      else note.textContent = `Everything the viewport shows; the ${aspect < screen ? 'taller' : 'wider'} shape adds room ${aspect < screen ? 'above and below' : 'at the sides'}.`;
      previewFrame.classList.toggle('transparent', settings.transparent);
      this.schedulePreview(settings, preview, error);
    };
    scene.addEventListener('change', update);
    tilt.addEventListener('input', update);
    reset.addEventListener('click', () => {
      tilt.valueAsNumber = automatic;
      update();
    });
    preset.addEventListener('change', () => {
      const p = presets[Number(preset.value)];
      if (preset.value === '' || p === undefined) return;
      width.value = String(p.width);
      height.value = String(p.height);
      update();
    });
    for (const input of [width, height, transparent, framingScreen, framingFit]) input.addEventListener('input', update);

    this.modal.open({
      title: 'Save image',
      className: 'save-image',
      body: [
        h('div', { class: 'field-row' }, h('span', { class: 'field-label' }, 'Scene'), scene),
        form,
        angles,
        error,
        previewFrame,
        note,
      ],
      buttons: [
        { label: 'Cancel' },
        {
          label: 'Save…',
          primary: true,
          action: async () => {
            const settings = read();
            if (settings === undefined) return false;
            if (settings.framing !== 'meadow') saveSetting('saveImage', settings);
            return this.save(settings, error);
          },
        },
      ],
      onClose: () => {
        if (this.previewTimer !== undefined) {
          clearTimeout(this.previewTimer);
          this.previewTimer = undefined;
          this.pendingPreviews--;
        }
        this.dropPreview();
      },
    });
    update();
  }

  /** Renders at the exact size and hands the PNG to main's save dialog. */
  async save(settings: ImageSettings, error?: HTMLElement): Promise<boolean> {
    let png: Uint8Array;
    const source = this.host.source();
    const content = this.host.content();
    const version = parseVersionFileName(source?.split(/[\\/]/).pop() ?? '');
    let suggested = this.host.fileBase() + (settings.framing === 'meadow' ? '.meadow.png' : '.png');
    try {
      if (settings.framing === 'meadow' && content && version?.kind === 'schematic') {
        const photo = defaultPhoto(content.volume.size);
        photo.tilt = settings.pitch ?? photo.tilt;
        suggested = photoFileName(version, photoExport(photo, content.volume.size));
      }
      png = await this.render(settings, settings.width, settings.height);
    } catch (e) {
      if (error !== undefined) error.textContent = e instanceof Error ? e.message : String(e);
      return false;
    }
    const result = await this.api.saveImage(png, suggested, source);
    if (result.ok) {
      this.host.saved(result.path);
      return true;
    }
    // Cancelled in the native dialog: keep this one open to try again.
    if (!result.canceled && error !== undefined) error.textContent = result.message;
    return false;
  }

  private async render(settings: ImageSettings, width: number, height: number): Promise<Uint8Array> {
    if (settings.framing === 'meadow') {
      const content = this.host.content();
      if (!content) throw new Error('Open a Schematic first.');
      return this.host.viewer.capture({ width, height, photograph: { ...content.photograph(), pitch: settings.pitch } });
    }
    const view = settings.framing === 'fit' ? this.host.fittedView() : undefined;
    return this.host.viewer.capture({ width, height, transparent: settings.transparent, ...(view === undefined ? {} : { view }) });
  }

  private schedulePreview(settings: ImageSettings, img: HTMLImageElement, error: HTMLElement): void {
    if (this.previewTimer !== undefined) clearTimeout(this.previewTimer);
    else this.pendingPreviews++;
    this.previewTimer = window.setTimeout(() => {
      this.previewTimer = undefined;
      const size = settings.framing === 'meadow' ? { width: 300, height: 450 } : previewSize(settings.width, settings.height);
      this.render(settings, size.width, size.height)
        .then((png) => {
          this.dropPreview();
          this.previewUrl = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
          img.src = this.previewUrl;
          img.width = size.width;
          img.height = size.height;
        })
        .catch((e: unknown) => {
          img.removeAttribute('src');
          error.textContent = e instanceof Error ? e.message : String(e);
        })
        .finally(() => {
          this.pendingPreviews = Math.max(0, this.pendingPreviews - 1);
        });
    }, 120);
  }

  private dropPreview(): void {
    if (this.previewUrl !== undefined) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = undefined;
  }
}
