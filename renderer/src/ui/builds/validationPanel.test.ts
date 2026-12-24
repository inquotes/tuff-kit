import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VersionValidation } from '../../core/validation.ts';
import type { WorkspaceBrief } from '../../preload/api.ts';
import { duration, ValidationPanel } from './validationPanel.ts';

// The renderer unit tests run under Node. Keep the text and button events from h().
class Element {
  children: (Element | string)[] = [];
  disabled = false;
  onclick?: () => void;
  setAttribute() {}
  querySelector() { return null; }
  append(child: Element | string, ...rest: Element[]) { this.children.push(child, ...rest); }
  replaceChildren() { this.children = []; }
  set textContent(text: string) { this.children = [text]; }
  get textContent(): string { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(' '); }
}

const buttons: Element[] = [];
const button = (label: string) => buttons.find(el => el.textContent === label)!;
const ref = { workspace: '/test', build: 'coop', number: 5 };
const brief: WorkspaceBrief = { name: 'coop', buildType: 'technical', palette: '', references: [], style: '', body: '' };
const untested: VersionValidation = { status: 'untested', reasons: ['No trial recorded.'] };
const measured: VersionValidation = {
  status: 'partial', reasons: ['Check the target.'],
  structural: { status: 'passed', checks: ['size: ok: within limits'] },
  evidence: {
    path: '/evidence', started: '2026-12-23T00:00:00Z', world: 'No players', limitations: ['One trial'],
    measureTicks: 36000, warmupTicks: 24000, profile: '{"items":["minecraft:egg"]}',
    rates: [{ item: 'minecraft:egg', delta: 10, perHour: 20 }],
    watch: 'minecraft:chicken', outside: 0, total: 15,
  },
};
const api = {
  readValidation: vi.fn<() => Promise<VersionValidation>>(),
  retestVersion: vi.fn<() => Promise<VersionValidation | undefined>>(),
  openValidationEvidence: vi.fn<() => Promise<void>>(),
};
const idle = async (panel: ValidationPanel) => {
  await new Promise(resolve => setImmediate(resolve));
  expect(panel.busy).toBe(false);
};

beforeEach(() => {
  buttons.length = 0;
  vi.stubGlobal('document', { createElement(tag: string) {
    const el = new Element();
    if (tag === 'button') buttons.push(el);
    return el;
  } });
  vi.resetAllMocks();
  api.readValidation.mockResolvedValue(untested);
});
afterEach(() => { vi.unstubAllGlobals(); });

it('formats simulated time down to a single tick', () => {
  expect(duration(0)).toBe('0 s');
  expect(duration(73201)).toBe('1 h 1 min 0.05 s');
});

it('keeps legacy Versions quiet unless they have simulation evidence', async () => {
  const panel = new ValidationPanel(api, ref, { ...brief, buildType: undefined, palette: 'stone' });
  await idle(panel);
  expect(panel.element.hidden).toBe(true);
  api.readValidation.mockResolvedValue(measured);
  panel.reload(undefined);
  await idle(panel);
  expect(panel.element.hidden).toBe(false);
  for (const text of ['v005', 'Partially verified', 'Check the target.', '30 min', '20 min warm-up', '20 / h', '+10 net',
    '0 / 15 outside', 'Includes warm-up', 'No players', 'One trial', '/evidence', measured.evidence!.profile, 'Structural checks', 'Passed', 'size: ok']) {
    expect(panel.element.textContent).toContain(text);
  }
  button('Open evidence').onclick!();
  await idle(panel);
  expect(api.openValidationEvidence).toHaveBeenCalledWith(ref, measured.evidence!.started);
});

it('rejoins an active retest after switching Versions and refreshes both views', async () => {
  const panel = new ValidationPanel(api, ref, brief);
  await idle(panel);
  expect(panel.element.hidden).toBe(false);
  expect(panel.element.textContent).toContain('Untested');
  expect(panel.element.textContent).not.toContain('Structural checks');
  let finish!: (value: VersionValidation) => void;
  api.retestVersion.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  button('Retest').onclick!();
  expect(button('Retest').disabled).toBe(true);
  const other = new ValidationPanel(api, { ...ref, number: 6 }, { ...brief, buildType: 'both' });
  const again = new ValidationPanel(api, ref, brief);
  expect(again.element.textContent).toContain('Retesting');
  await idle(other);
  expect(other.element.hidden).toBe(false);
  finish({ ...measured, status: 'failed' });
  await idle(again);
  expect(api.retestVersion).toHaveBeenCalledTimes(1);
  expect(api.retestVersion).toHaveBeenCalledWith(ref);
  expect(panel.element.textContent).toContain('Failed');
  expect(again.element.textContent).toContain('Failed');
  expect(other.element.textContent).toContain('Untested');
});

it('recovers after cancellation and errors, then discards stale results on a Version change', async () => {
  const panel = new ValidationPanel(api, ref, brief);
  await idle(panel);
  api.retestVersion.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('Java unavailable')).mockResolvedValueOnce(measured);
  button('Retest').onclick!();
  await idle(panel);
  expect(panel.element.textContent).toContain('Untested');
  expect(panel.element.textContent).not.toContain('failed');
  button('Retest').onclick!();
  await idle(panel);
  expect(panel.element.textContent).toContain('Java unavailable');
  expect(button('Retest').disabled).toBe(false);
  button('Retest').onclick!();
  panel.reload(brief);
  await idle(panel);
  expect(panel.element.textContent).not.toContain('Java unavailable');
  expect(panel.element.textContent).not.toContain('/evidence');
  api.readValidation.mockResolvedValue({ ...measured, status: 'passed' });
  button('Refresh').onclick!();
  await idle(panel);
  expect(panel.element.textContent).toContain('/evidence');
});
