import type { PublicationAction, PublicationResult, TuffkitApi, VersionRef } from '../../preload/api.ts';
import type { Review } from '../../node/publication/review.ts';
import type { Draft } from '../../node/publication/source.ts';
import type { Feature } from '../../node/publication/guidance.ts';
import { versionId } from '../../core/workspace/names.ts';
import { stackSummary } from '../../core/stacks.ts';
import { h } from '../dom.ts';
import { galleryEditor } from './gallery.ts';
import './publication.css';

const button = (text: string, run: () => void, primary = false) => {
  const control = h('button', {type:'button',class:primary ? 'cta' : ''}, text);
  control.onclick = run;
  return control;
};
const row = (...nodes: HTMLElement[]) => h('div',{class:'pub-row'},...nodes);
const details = (label: string, data: unknown) =>
  h('details',{},h('summary',{},label),h('pre',{},JSON.stringify(data,null,2)));

function page(review: Review, images: Record<string,string>) {
  const m = review.manifest;
  const picture = (id: string, markers: Feature['markers'] = []) => {
    const asset = m.assets[id];
    if (!asset || !images[asset.file]) return h('p',{class:'problem'},'Missing image · ' + id);
    const frame = h('div',{class:'pub-frame'}, h('img',{src:images[asset.file],alt:asset.alt}));
    markers.forEach((mark,i) => {
      const dot = h('span',{title:mark.title},String(i+1));
      dot.style.left = mark.x + '%';
      dot.style.top = mark.y + '%';
      frame.append(dot);
    });
    const figure = h('figure',{},frame,h('figcaption',{},id + ' · ' + asset.alt));
    return figure;
  };
  const content = h('section',{},
    h('div',{class:'pub-label'},[m.category,...m.archetypes].join(' / ')),
    h('h2',{},m.title || 'Untitled Build'),h('p',{},m.summary),
    h('div',{class:'pub-images'},...m.gallery.photos.map(id => picture(id))));
  for (const feature of m.explore ?? []) {
    content.append(h('div',{class:'pub-label'},feature.name),h('h3',{},feature.title),
      h('p',{},feature.text),picture(feature.asset,feature.markers));
    for (const [index,mark] of (feature.markers ?? []).entries())
      content.append(h('p',{},h('strong',{},String(index+1) + '. ' + mark.title + ' '),mark.text));
  }
  const u = m.usage;
  if (u) {
    content.append(h('h3',{},'Usage'),h('p',{},u.text));
    if (u.note) content.append(h('p',{class:'warn'},u.note));
    if (u.illustration) content.append(h('p',{},u.illustration.label),picture(u.illustration.asset));
    for (const task of u.tasks ?? []) content.append(h('strong',{},task.title),h('ol',{},...task.steps.map(step => h('li',{},step))));
    const v = u.verification;
    if (v) content.append(h('strong',{},v.summary + ' · ' + v.inGame),h('p',{},v.evidence));
  }
  content.append(h('h3',{},'Credits'));
  for (const c of m.credits) content.append(h('p',{},c.creator + ' · ' + c.contribution + ' ' + (c.url ?? '')));
  for (const b of m.incorporates ?? []) content.append(h('p',{},b.title + ' (' + b.id + ') · ' + b.description));
  content.append(details('Private evidence and open questions',{...review.writing.evidence, files:review.sources}));
  return content;
}

function checklist(review: Review, images: Record<string,string>) {
  const {items} = review.manifest;
  function table(counts: Record<string,number>) {
    const rows = h('table',{},h('thead',{},h('tr',{},...['Item','Units','Stacks and remainder'].map(t => h('th',{},t)))));
    for (const [id,n] of Object.entries(counts).sort((a,b) => b[1] - a[1])) {
      const display = items[id]?.display;
      const limit = display?.stack;
      const summary = limit && stackSummary(n,limit);
      const icon = display && images[display.icon.file];
      rows.append(h('tr',{},h('td',{},icon && h('img',{src:icon,alt:''}),display?.name ?? id),
        h('td',{},String(n)), h('td',{},!summary ? 'Check limit' : limit === 1 ? summary.slots + ' slots' :
          summary.stacks + ' × ' + limit + ' + ' + summary.remainder)));
    }
    return rows;
  }
  const finished = Object.fromEntries(Object.entries(items).flatMap(([id,item]) => item.quantity ? [[id,item.quantity]] : []));
  return h('section',{},h('p',{},review.manifest.assumptions),
    h('div',{class:'pub-tables'},h('div',{},h('h3',{},'Materials'),table(finished)),
      h('div',{},h('h3',{},'Raw Ingredients'),table(review.raw))),
    details('Placement, setup, recipe and display evidence',review.report),details('Selected recipes and icons',items));
}

export function openPublication(api: TuffkitApi, ref: VersionRef, studio: () => void) {
  const body = h('main',{});
  const tabs = h('nav',{});
  const message = h('div',{role:'status'});
  const dirty = () => !!body.querySelector('[data-dirty="true"]');
  const close = () => {
    if (dirty() && !window.confirm('Discard unsaved Release edits?')) return false;
    dialog.close();
    return true;
  };
  const dialog = h('dialog',{class:'publication'},
    h('header',{},h('strong',{},'Release  /  ' + versionId(ref.build,ref.number)),tabs,button('Close',close)),
    message,body);
  dialog.oncancel = event => { event.preventDefault(); close(); };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();

  let current: PublicationResult = {};
  const send = async (action: PublicationAction) => {
    dialog.setAttribute('aria-busy','true');
    message.textContent = 'Checking ' + ref.build + '…';
    try {
      const result = await api.publication(ref,action);
      message.textContent = result.message ?? '';
      if (result.review) {
        current = result;
        show('Review');
      }
      return result;
    } catch (e) {
      message.textContent = (e as Error).message;
      return undefined;
    } finally {
      dialog.removeAttribute('aria-busy');
    }
  };

  function selection(draft?: Draft) {
    const id = h('input',{value:draft?.id ?? ref.build,readOnly:!!draft});
    const java = h('input',{placeholder:'e.g. 26.3',value:draft?.schematic.java ?? ''});
    const jar = h('input',{type:'checkbox'});
    body.replaceChildren(h('h2',{},'Prepare this Version'),
      h('p',{},draft ? 'Currently pinned to ' + draft.schematic.version + '. Switching keeps your edits for rechecking.' :
        'Confirm the permanent Build ID and Java release. Kit checks the selected file against the matching client.'),
      row(h('label',{},'Build ID ',id),h('label',{},'Java ',java)),
      h('label',{},jar,' Choose a client JAR manually'),
      row(button('Pin Version and check files',() => void send({kind:'pin',id:id.value,java:java.value.trim(),chooseJar:jar.checked}),true)));
  }

  function edit(review: Review, field: 'writing'|'materials') {
    const text = h('textarea',{'aria-label':field,spellcheck:false});
    text.value = JSON.stringify(field === 'writing' ? review.writing : review.options,null,2);
    text.oninput = () => { text.dataset.dirty = 'true'; };
    const save = button('Save and recheck',() => {
      try { void send({kind:'correct',field,token:review.editToken,value:JSON.parse(text.value)}); }
      catch (e) { message.textContent = (e as Error).message; }
    },true);
    return h('section',{},h('p',{},field === 'writing'
      ? 'Edit the player page and private evidence separately below. Keep unresolved questions in evidence.'
      : 'Review setup corrections, recipe choices, bases and display exceptions. See the source counts below.'),
      row(save,button('Discard edits',() => { text.dataset.dirty = 'false'; show('Review'); })),
      text,field === 'materials' && details('Sources and exceptions',review.report));
  }

  function approval(review: Review) {
    const section = h('section',{class:'pub-checks'},h('h3',{},'Editor review'));
    const checks = review.checks.map(label => {
      const input = h('input',{type:'checkbox',checked:review.approved,disabled:review.approved});
      section.append(h('label',{},input,label));
      return input;
    });
    const approve = button('Approve revision ' + review.manifest.revision,() =>
      void send({kind:'approve',token:review.token,checked:review.checks}),true);
    approve.disabled = true;
    section.onchange = () => { approve.disabled = !!review.errors.length || !checks.every(c => c.checked); };
    section.append(review.approved ? button('Export approved directory',() => void send({kind:'export'}),true) : approve);
    return section;
  }

  function show(tab: string) {
    const {review,images = {},draft} = current;
    if (!review) return;
    body.scrollTop = 0;
    tabs.replaceChildren(...['Review','Gallery','Writing','Materials','Source'].map(name => {
      const item = button(name,() => {
        if (dirty()) { message.textContent = 'Save or discard your edits first.'; return; }
        message.textContent = '';
        show(name);
      });
      item.setAttribute('aria-pressed',String(name===tab));
      return item;
    }));
    if (tab === 'Source') { selection(draft); return; }
    if (tab === 'Gallery') {
      body.replaceChildren(row(button('Open Studio',() => { if (close()) studio(); }),
        button('Discard gallery edits',() => show('Gallery'))));
      void send({kind:'gallery'}).then(result => {
        if (result?.gallery) body.append(galleryEditor(result.gallery,async edits => {
          if (!await send({kind:'photos',edits})) throw Error(message.textContent ?? 'Could not save.');
        }));
      });
      return;
    }
    if (tab === 'Writing' || tab === 'Materials') {
      body.replaceChildren(edit(review,tab === 'Writing' ? 'writing' : 'materials'));
      return;
    }
    const m = review.manifest, s = m.schematic;
    const tools = row(button('Recheck',() => void send({kind:'review'})),
      button('Copy publication prompt',() => void send({kind:'prompt'})),
      button('Open draft folder',() => void send({kind:'folder'})));
    body.replaceChildren(
      h('div',{class:'pub-label'},m.id + '  /  Revision ' + m.revision + (review.approved ? '  ·  Approved' : '  ·  Draft')),
      h('h2',{},s.version + '  ·  Java ' + s.java + '  ·  ' + [s.width,s.height,s.depth].join(' × ') + '  ·  ' + s.blocks.toLocaleString() + ' blocks'),
      h('code',{},s.file + '  ·  ' + s.bytes + ' bytes  ·  ' + s.sha256),tools,
      ...review.errors.map(t => h('p',{class:'problem'},'Error · ' + t)),
      ...review.warnings.map(t => h('p',{class:'warn'},'Warning · ' + t)),
      ...review.changes.map(t => h('p',{},t)),
      ...review.suggestions.map(t => h('p',{class:'hint'},'Suggestion · ' + t)),
      page(review,images),checklist(review,images),details('Full player manifest',m),approval(review));
  }

  void send({kind:'status'}).then(result => {
    if (!result) return;
    selection(result.draft);
    if (result.draft?.number === ref.number) void send({kind:'review'});
  });
}
