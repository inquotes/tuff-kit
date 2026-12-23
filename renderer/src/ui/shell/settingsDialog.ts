/**
 * The Settings dialog: the Workspace folder (shown, typed, or chosen with the native dialog), what
 * state it is in, and what to do about it (set it up, link buildkit). Choosing a folder applies at
 * once (that is what the native dialog means); a typed path applies with "Use this folder" or Enter.
 * The status part follows the store while the dialog is open.
 */

import type { WorkspaceStatus, TuffkitApi, AISettingsAction } from '../../preload/api.ts';
import { h } from '../dom.ts';
import type { Modal } from '../modal.ts';
import type { Toast } from '../shared/toast.ts';
import type { WorkspaceStore } from '../workspace/store.ts';

export interface SettingsContext {
  readonly api: TuffkitApi;
  readonly store: WorkspaceStore;
  readonly modal: Modal;
  readonly toast: Toast;
}

/** An absolute path on this system: `/…` or `C:\…` (also `C:/…`, `\\server\share`). */
export function isAbsolutePath(text: string): boolean {
  return text.startsWith('/') || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\');
}

function dirOf(status: WorkspaceStatus | undefined): string {
  return status === undefined || status.state === 'unset' ? '' : status.dir;
}

/** Ready, with build scripts able to import buildkit: nothing left to do. */
function allGood(status: WorkspaceStatus | undefined): boolean {
  return status?.state === 'ready' && status.buildkit.state === 'linked';
}

function creditOptions(api:TuffkitApi) {
  const creator = h('input',{type:'text','aria-label':'Default creator'});
  const contribution = h('input',{type:'text','aria-label':'Default contribution'});
  const save = h('button',{type:'button'},'Save default');
  const clear = h('button',{type:'button'},'Clear default');
  const status = h('span',{role:'status',class:'dim'});
  const root = h('div',{class:'settings-credit'},
    h('div',{class:'cap'},'Default Release credit'),
    h('p',{class:'dim'},'Fills empty credits in this profile. You can edit the credit on each Release.'),
    h('div',{class:'settings-folder'},h('label',{class:'field'},'Creator',creator),
      h('label',{class:'field'},'Contribution',contribution)),
    h('div',{class:'settings-actions'},save,clear,status));

  async function update(action:'load'|'save'|'clear') {
    root.inert = true;
    try {
      const value = action === 'save' ? {creator:creator.value,contribution:contribution.value}
        : action === 'clear' ? null : undefined;
      const credit = await api.releaseCredit(value);
      creator.value = credit?.creator ?? '';
      contribution.value = credit?.contribution ?? 'Build design';
      clear.hidden = !credit;
      save.disabled = true;
      status.textContent = action === 'load' ? '' : credit ? 'Default saved' : 'Default cleared';
    } catch (e) {
      status.textContent = (e as Error).message;
    } finally { root.inert = false; }
  }
  root.oninput = () => {
    save.disabled = !creator.value.trim() || !contribution.value.trim();
    status.textContent = save.disabled ? 'Enter both fields' : 'Unsaved';
  };
  root.onkeydown = event => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      event.stopPropagation();
      save.click();
    }
  };
  save.onclick = () => void update('save');
  clear.onclick = () => void update('clear');
  void update('load');
  return root;
}

function releaseOptions(api:TuffkitApi) {
  const key = h('input',{type:'password',autocomplete:'off','aria-label':'OpenAI API key',placeholder:'OpenAI API key'});
  const save = h('button',{type:'button'},'Save and enable');
  const remove = h('button',{type:'button'},'Remove key');
  const enabled = h('input',{type:'checkbox'});
  const toggle = h('label',{},enabled,' Automatically use API credits on new Release drafts');
  const status = h('p',{role:'status',class:'dim'});
  const root = h('div',{class:'settings-ai'},
    h('div',{class:'cap'},'Release AI · OpenAI'),
    h('p',{class:'dim'},'New drafts use up to two paid requests for scene and tour planning and editing. Kit sends excerpts of the Brief and Version notes, block locations, clear spaces, inventory summaries, draft copy and reduced images. Your key is encrypted in this profile.'),
    status,toggle,h('div',{class:'settings-folder'},key,save,remove));
  async function update(action:AISettingsAction) {
    root.inert = true;
    try {
      const settings = await api.releaseSettings(action);
      remove.hidden = toggle.hidden = !settings.configured;
      enabled.checked = settings.automatic;
      key.placeholder = settings.configured ? 'Replace OpenAI key' : 'OpenAI API key';
      status.textContent = settings.configured ? 'Key saved · GPT-5.4' : 'Local drafts only';
    } catch (e) {
      if (action.kind === 'automatic') enabled.checked = !action.enabled;
      status.textContent = (e as Error).message;
    } finally { root.inert = false; }
  }
  save.onclick = () => {
    const value = key.value;
    key.value = '';
    void update({kind:'save',key:value});
  };
  key.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); save.click(); }
  };
  enabled.onchange = () => void update({kind:'automatic',enabled:enabled.checked});
  remove.onclick = () => {
    if (window.confirm('Remove the saved key from this Kit profile?')) void update({kind:'remove'});
  };
  void update({kind:'status'});
  return root;
}

export function openSettings(context: SettingsContext): void {
  const { store, modal, toast } = context;
  const input = h('input', { type: 'text', spellcheck: 'false', placeholder: 'Choose or type a folder (an absolute path)', 'aria-label': 'Workspace folder' });
  const choose = h('button', { type: 'button' }, 'Choose…');
  const statusBox = h('div', { class: 'settings-status', role: 'status' });
  const error = h('p', { class: 'field-error', role: 'alert' });
  /** The folder last put in the input by the dialog; a different value is the owner's typing. */
  let shownDir = dirOf(store.status);
  input.value = shownDir;
  let busy = false;

  const primary = (): HTMLButtonElement | null => input.closest('dialog')?.querySelector<HTMLButtonElement>('.modal-buttons button.primary') ?? null;
  const typed = (): string => input.value.trim();
  const updateApply = (): void => {
    const button = primary();
    if (button !== null) button.disabled = busy || typed() === '' || typed() === dirOf(store.status);
  };

  /** Runs one Workspace action with the controls disabled; shows a thrown error in the dialog. */
  const act = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    error.textContent = '';
    for (const button of statusBox.querySelectorAll('button')) button.disabled = true;
    choose.disabled = true;
    updateApply();
    try {
      await action();
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      choose.disabled = false;
      render();
    }
  };

  const button = (label: string, run: () => Promise<void>, primaryButton = false): HTMLButtonElement => {
    const b = h('button', { type: 'button', class: primaryButton ? 'small primary' : 'small' }, label);
    b.addEventListener('click', () => void act(run));
    return b;
  };
  const setUp = (): Promise<void> =>
    store.setUp().then((result) => {
      if (!result.ok) error.textContent = result.message;
    });

  const render = (): void => {
    const status = store.status;
    // Follow the store's folder unless the owner is typing another one.
    if (input.value === shownDir || input.value.trim() === '') {
      shownDir = dirOf(status);
      input.value = shownDir;
    }
    statusBox.className = 'settings-status';
    if (status === undefined) {
      statusBox.replaceChildren(h('p', { class: 'dim' }, 'Asking where the Workspace is…'));
    } else if (status.state === 'unset') {
      statusBox.replaceChildren(h('p', { class: 'dim' }, 'No Workspace yet. Choose a folder (an empty one is fine) or type its path.'));
    } else if (status.state === 'missing') {
      statusBox.classList.add('warn');
      statusBox.replaceChildren(
        h('p', {}, h('strong', {}, 'This folder can’t be found. '), `${status.message}.`),
        h('p', { class: 'dim' }, 'It is still the Workspace, and the app notices when it is back. Or choose another.'),
      );
    } else if (status.state === 'not-a-workspace') {
      statusBox.classList.add('warn');
      statusBox.replaceChildren(
        h('p', {}, h('strong', {}, 'Not a Workspace yet. '), status.empty ? 'The folder is empty.' : 'The folder has no palettes/ or builds/ folder.'),
        h(
          'p',
          { class: 'dim' },
          'Setting it up makes palettes/ and builds/ in it',
          status.canLinkBuildkit ? ', and package.json with a link to buildkit so build scripts there can import it.' : '. This copy of the app can’t link buildkit (it isn’t running from a tuff-kit checkout).',
        ),
        h('div', { class: 'settings-actions' }, button('Set it up', setUp, true)),
      );
    } else if (status.buildkit.state === 'linked') {
      statusBox.classList.add('ok');
      const snapshot = store.snapshot;
      const counts = snapshot === undefined ? '' : ` ${plural(snapshot.palettes.length, 'Palette')}, ${plural(snapshot.builds.length, 'Build')}.`;
      statusBox.replaceChildren(h('p', {}, h('strong', {}, '✓ Workspace ready.'), counts));
    } else {
      statusBox.classList.add('warn');
      const link = status.buildkit;
      const copy = h('button', { type: 'button', class: 'small' }, 'Copy');
      copy.addEventListener('click', () => {
        navigator.clipboard.writeText(link.fix).then(
          () => toast.show('Copied the command'),
          () => toast.show('Could not copy; select the command instead'),
        );
      });
      statusBox.replaceChildren(
        h(
          'p',
          {},
          h('strong', {}, 'Build scripts here can’t import buildkit yet. '),
          link.state === 'missing' ? 'It is not linked.' : `The link points to ${link.target}, which isn’t there.`,
        ),
        h('p', { class: 'dim' }, 'To fix it, run this in the tuff-kit checkout:'),
        h('div', { class: 'settings-command' }, h('code', {}, link.fix), copy),
        h(
          'div',
          { class: 'settings-actions' },
          status.canLinkBuildkit ? button('Link buildkit', setUp, true) : undefined,
          button('Check again', () => store.refresh()),
        ),
      );
    }
    if (busy) for (const b of statusBox.querySelectorAll('button')) b.disabled = true;
    updateApply();
  };

  choose.addEventListener('click', () =>
    void act(async () => {
      const status = await store.chooseWorkspace();
      if (status !== undefined) input.value = shownDir = dirOf(status);
    }),
  );
  input.addEventListener('input', () => {
    error.textContent = '';
    updateApply();
  });

  const unsubscribe = store.subscribe((update) => {
    if (update.status || update.snapshot) render();
  });
  modal.open({
    title: 'Settings',
    className: 'settings',
    body: [
      h('label', { class: 'cap', for: 'settings-workspace' }, 'Workspace folder'),
      h('div', { class: 'settings-folder' }, input, choose),
      h('p', { class: 'dim settings-about' }, 'The private folder that holds ', h('code', {}, 'palettes/'), ' and ', h('code', {}, 'builds/'), '. The app watches ', h('code', {}, 'builds/'), ' for new Versions.'),
      statusBox,
      error,
      creditOptions(context.api),
      releaseOptions(context.api),
    ],
    buttons: [
      { label: 'Close' },
      {
        label: 'Use this folder',
        primary: true,
        action: async () => {
          const dir = typed();
          if (dir === '' || dir === dirOf(store.status)) return false;
          if (!isAbsolutePath(dir)) {
            error.textContent = 'Give the folder’s full path (starting with /), or use Choose….';
            input.focus();
            return false;
          }
          let status: WorkspaceStatus | undefined;
          await act(async () => {
            status = await store.setWorkspace(dir);
            input.value = shownDir = dirOf(status);
          });
          if (allGood(status)) {
            toast.show(['Workspace: ', h('code', {}, dirOf(status))]);
            return true;
          }
          // The modal enables its button again after this returns; then it should follow the input.
          setTimeout(updateApply, 0);
          return false;
        },
      },
    ],
    onClose: unsubscribe,
  });
  input.id = 'settings-workspace';
  render();
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
