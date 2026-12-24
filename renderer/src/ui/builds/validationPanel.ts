import type { VersionValidation } from '../../core/validation.ts';
import type { TuffkitApi, WorkspaceBrief, WorkspaceVersionRef } from '../../preload/api.ts';
import { h } from '../dom.ts';
import { formatWhen, versionLabel } from './domHelpers.ts';
import './validation.css';

type ValidationApi = Pick<TuffkitApi, 'readValidation' | 'retestVersion' | 'openValidationEvidence'>;
type Evidence = NonNullable<VersionValidation['evidence']>;
const status = {
  passed: ['Passed', 'ok'],
  failed: ['Failed', 'failed'],
  partial: ['Partially verified', 'warn'],
  untested: ['Untested', ''],
} as const;
const rate = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });
const id = (name: string) => name.replace(/^minecraft:/, '').replaceAll('_', ' ');

/** In-game time at 20 ticks per second, independent of how fast GameTest ran. */
export function duration(ticks: number): string {
  const hours = Math.floor(ticks / 72000);
  const minutes = Math.floor(ticks / 1200) % 60;
  const seconds = (ticks % 1200) / 20;
  return [hours && hours + ' h', minutes && minutes + ' min', seconds && seconds + ' s'].filter(Boolean).join(' ') || '0 s';
}

function metrics(evidence: Evidence): HTMLElement {
  const { measureTicks, warmupTicks, watch, outside, total } = evidence;
  const metric = (label: string, value: string, note: string) =>
    h('div', {}, h('span', { class: 'dim' }, label), h('strong', {}, value), h('span', { class: 'dim' }, note));
  return h('div', { class: 'validation-metrics' },
    metric('Measured time', duration(measureTicks), duration(warmupTicks) + ' warm-up'),
    ...evidence.rates.map(({ item, delta, perHour }) =>
      metric(id(item), rate.format(perHour) + ' / h', (delta > 0 ? '+' : '') + delta.toLocaleString('en-US') + ' net')),
    watch && outside !== undefined && total !== undefined &&
      metric(id(watch) + ' sightings', outside.toLocaleString('en-US') + ' / ' + total.toLocaleString('en-US') + ' outside', 'Includes warm-up'),
  );
}

function details(evidence: Evidence): HTMLDetailsElement {
  const list = evidence.limitations.map(text => h('li', {}, text));
  return h('details', {},
    h('summary', {}, 'Conditions and limitations'),
    h('div', { class: 'validation-details' },
      h('div', {}, evidence.world),
      h('div', { class: 'dim' }, evidence.measureTicks.toLocaleString('en-US') + ' ticks measured after ' +
        evidence.warmupTicks.toLocaleString('en-US') + ' warm-up ticks'),
      list.length > 0 && h('ul', {}, ...list),
      h('details', {}, h('summary', {}, 'Simulation profile'), h('pre', {}, evidence.profile)),
      h('div', { class: 'cap' }, 'Evidence folder'),
      h('code', {}, evidence.path),
    ),
  );
}

// A retest can outlast the selection. Rejoin it if the owner comes back to this Version.
const running = new Map<string, Promise<VersionValidation | undefined>>();

export class ValidationPanel {
  readonly element = h('section', { class: 'validation', hidden: true });
  private readonly result = h('div', { class: 'validation-result' });
  private readonly badge = h('span', { role: 'status' });
  private readonly when = h('span', { class: 'dim' });
  private readonly error = h('div', { class: 'error', role: 'alert' });
  private readonly refresh = h('button', { type: 'button', class: 'small quiet', title: 'Read the latest evidence' }, 'Refresh');
  private readonly retest = h('button', { type: 'button', class: 'small', title: 'Run this Version in a disposable GameTest world' }, 'Retest');
  private readonly open = h('button', { type: 'button', class: 'small link' }, 'Open evidence');
  private readonly key: string;
  private validation?: VersionValidation;
  private expected = false;
  private changed = false;
  private pending = false;

  constructor(private readonly api: ValidationApi, private readonly ref: WorkspaceVersionRef, brief: WorkspaceBrief | undefined) {
    this.key = JSON.stringify([ref.workspace, ref.build, ref.number]);
    const label = versionLabel(ref.number);
    this.element.setAttribute('aria-label', 'Validation for ' + label);
    this.element.append(
      h('div', { class: 'validation-head' }, h('span', { class: 'cap' }, 'Simulation · ' + label), this.badge, this.when,
        h('span', { class: 'spacer' }), this.refresh, this.retest),
      this.error, this.result,
    );
    this.refresh.onclick = () => void this.run('read');
    this.retest.onclick = () => void this.run('retest');
    this.open.onclick = () => void this.run('open');
    this.reload(brief);
  }

  get busy(): boolean { return this.pending; }

  /** The Brief or Schematic changed. Never present the previous result against new inputs. */
  reload(brief: WorkspaceBrief | undefined): void {
    this.expected = brief?.buildType === 'technical' || brief?.buildType === 'both' || brief?.validation?.enabled === true;
    this.show(undefined);
    if (this.pending) this.changed = true;
    else void this.run('read');
  }

  private show(value: VersionValidation | undefined): void {
    this.validation = value;
    const evidence = value?.evidence;
    const expanded = this.result.querySelector<HTMLDetailsElement>('.validation-links details')?.open;
    this.result.replaceChildren();
    this.when.textContent = evidence ? formatWhen(Date.parse(evidence.started)) : '';
    this.when.title = evidence?.started ?? '';
    if (value) {
      if (evidence) this.result.append(metrics(evidence));
      for (const reason of value.reasons) this.result.append(h('div', {}, reason));
      if (evidence) {
        const info = details(evidence);
        info.open = !!expanded;
        this.result.append(h('div', { class: 'validation-links' }, info, this.open));
      }
      if (value.structural) {
        const [label, tone] = status[value.structural.status];
        this.result.append(h('details', { class: 'validation-checks' },
          h('summary', {}, 'Structural checks ', h('span', { class: 'pill ' + tone }, label)),
          h('ul', {}, ...value.structural.checks.map(check => h('li', {}, check))),
        ));
      }
    }
  }

  private async run(action: 'read' | 'retest' | 'open'): Promise<void> {
    if (this.pending) return;
    this.pending = true;
    this.error.textContent = '';
    this.open.disabled = this.refresh.disabled = this.retest.disabled = true;
    const ongoing = running.get(this.key);
    const testing = action === 'retest' || !!ongoing;
    this.element.hidden = !this.expected && !this.validation?.evidence && !testing;
    this.badge.className = 'dim';
    this.badge.textContent = testing ? 'Retesting…' : action === 'open' ? 'Opening…' : 'Reading evidence…';
    try {
      if (action === 'open') {
        await this.api.openValidationEvidence(this.ref, this.validation!.evidence!.started);
      } else {
        let test = ongoing;
        if (action === 'retest' && !test) {
          test = this.api.retestVersion(this.ref).finally(() => running.delete(this.key));
          running.set(this.key, test);
        }
        const value = (test && await test) ?? await this.api.readValidation(this.ref);
        if (!this.changed) this.show(value);
      }
    } catch (error) {
      if (testing) {
        // An interrupted trial may have changed which earlier measurements are still valid.
        const latest = await this.api.readValidation(this.ref).catch(() => undefined);
        if (!this.changed) this.show(latest);
      } else if (action === 'read') this.show(undefined);
      const message = error instanceof Error ? error.message : String(error);
      const problem = testing ? 'Retest failed. ' : action === 'open' ? 'Couldn’t open evidence. ' : 'Couldn’t read validation. ';
      this.error.textContent = problem + message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    } finally {
      this.pending = false;
      this.open.disabled = this.refresh.disabled = this.retest.disabled = false;
      this.element.hidden = !this.expected && !this.validation?.evidence && !this.error.textContent;
      const [label, tone] = this.validation ? status[this.validation.status] : ['Unavailable', ''];
      this.badge.className = 'pill ' + tone;
      this.badge.textContent = label;
      if (this.changed) {
        this.changed = false;
        void this.run('read');
      }
    }
  }
}
