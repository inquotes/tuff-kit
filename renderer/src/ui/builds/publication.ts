import type { PublicationAction, PublicationResult, TuffkitApi, VersionRef } from '../../preload/api.ts';
import type { Review } from '../../node/publication/review.ts';
import type { Draft } from '../../node/publication/source.ts';
import type { Feature, Page } from '../../node/publication/guidance.ts';
import { versionId } from '../../core/workspace/names.ts';
import { stackSummary } from '../../core/stacks.ts';
import { h } from '../dom.ts';
import { galleryEditor } from './gallery.ts';
import { checkedEnvironment } from '../../core/environment.ts';
import { environmentControls } from '../studio/environment.ts';
import { landscapes, lighting, type Photo } from '../../core/photo.ts';
import { materialsForm, pageEditor, type Panel } from './releaseForms.ts';
import './publication.css';

const button = (text: string, run: () => void, primary = false) => {
  const control = h('button', {type:'button',class:primary ? 'cta' : ''}, text);
  control.onclick = run;
  return control;
};
const row = (...nodes: HTMLElement[]) => h('div',{class:'pub-row'},...nodes);
const details = (label: string, data: unknown) =>
  h('details',{},h('summary',{},label),h('pre',{},JSON.stringify(data,null,2)));

function page(m:Page, assets:Review['manifest']['assets'], images:Record<string,string>, editor?:ReturnType<typeof pageEditor>,
  pictures = new Map<string,HTMLImageElement>()) {
  function heading(id:'usage'|'explore'|'credits',title:string) {
    return h('div',{class:'pub-heading','data-section':id},h('h2',{},title),
      editor && button('Edit '+title,() => editor.open(id)),
      editor && id !== 'credits' && button('Hide '+title,() => editor.remove(id)));
  }
  const picture = (id: string, markers: Feature['markers'] = []) => {
    const asset = assets[id];
    if (!asset || !images[asset.file]) return h('p',{class:'problem'},'Missing image · ' + id);
    // Reuse the decoded images as captions change. One asset can appear in both sections.
    const key = id + ':' + occurrence++;
    const image = pictures.get(key) ?? h('img',{src:images[asset.file],alt:asset.alt});
    pictures.set(key,image);
    const frame = h('div',{class:'pub-frame'},image);
    markers.forEach((mark,i) => {
      const dot = h('span',{title:mark.title},String(i+1));
      dot.style.left = mark.x + '%';
      dot.style.top = mark.y + '%';
      frame.append(dot);
    });
    const figure = h('figure',{},frame,h('figcaption',{},id + ' · ' + asset.alt));
    return figure;
  };
  let occurrence = 0;
  const content = h('div',{class:'pub-page'});
  if (m.explore?.length) content.append(heading('explore','Explore'));
  for (const [i,feature] of (m.explore ?? []).entries()) {
    const description = h('div',{},
      feature.name !== 'Explore' && h('div',{class:'pub-label'},feature.name),
      h('h3',{},feature.title),h('p',{},feature.text));
    for (const [index,mark] of (feature.markers ?? []).entries())
      description.append(h('p',{},h('strong',{},String(index+1) + '. ' + mark.title + ' · '),mark.text));
    if (editor) description.append(button('Edit view '+(i+1),() => editor.open('explore',i)));
    content.append(h('div',{class:'pub-explore'},picture(feature.asset,feature.markers),description));
  }
  const u = m.usage;
  if (u) {
    content.append(heading('usage','Usage'),h('p',{},u.text || 'Add instructions for players.'));
    if (u.note) content.append(h('p',{class:'warn'},u.note));
    if (u.illustration) content.append(h('p',{},u.illustration.label),picture(u.illustration.asset));
    for (const task of u.tasks ?? []) content.append(h('strong',{},task.title),h('ol',{},...task.steps.map(step => h('li',{},step))));
    const v = u.verification;
    if (v) content.append(h('details',{},h('summary',{},v.summary),h('p',{},v.evidence)));
  }
  content.append(heading('credits','Credits'));
  if (!m.credits.length) content.append(h('p',{class:'hint'},'Add a creator before approval.'));
  for (const c of m.credits) content.append(h('p',{},c.creator + ' · ' + c.contribution + ' ' + (c.url ?? '')));
  for (const b of m.incorporates ?? []) content.append(h('p',{},b.title + ' (' + b.id + ') · ' + b.description));
  return content;
}

function filmstrip(review:Review,images:Record<string,string>,photos:string[]) {
  const cover = h('img',{alt:''});
  const caption = h('figcaption',{});
  const strip = h('div',{class:'pub-images'});
  const figure = h('figure',{class:'pub-cover'},cover,strip,caption);
  photos.forEach((id,index) => {
    const asset = review.manifest.assets[id]!;
    const src = images[asset.file]!;
    const photo = button('',() => {
      cover.src = src;
      cover.alt = asset.alt;
      caption.textContent = (index === 0 ? 'Cover' : id) + ' · ' + asset.alt;
      for (const item of strip.children) item.setAttribute('aria-pressed',String(item === photo));
    });
    photo.append(h('img',{src,alt:asset.alt || id}));
    strip.append(photo);
    if (!index) photo.click();
  });
  cover.onclick = () => {
    const zoom = h('dialog',{class:'pub-zoom'},h('img',{src:cover.src,alt:cover.alt}));
    zoom.onclick = () => zoom.close();
    zoom.onclose = () => zoom.remove();
    figure.append(zoom);
    zoom.showModal();
  };
  return figure;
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
      rows.append(h('tr',{},h('td',{},icon && h('img',{src:icon,alt:''}),display?.name ?? id.replaceAll('_',' ')),
        h('td',{},String(n)), h('td',{},!items[id] ? 'Pending' : !summary ? 'Check limit' : limit === 1 ? summary.slots + ' slots' :
          summary.stacks + ' × ' + limit + ' + ' + summary.remainder)));
    }
    return rows;
  }
  const finished = review.report.counts.quantities;
  return h('section',{},h('p',{},review.manifest.assumptions),
    h('div',{class:'pub-tables'},h('div',{},h('h3',{},'Materials'),table(finished)),
      h('div',{},h('h3',{},'Raw Ingredients'),Object.keys(review.raw).length ? table(review.raw) :
        h('p',{class:'hint'},'Totals will appear once the material checks are resolved.'))),
    details('Placement, setup, recipe and display evidence',review.report),details('Selected recipes and icons',items));
}

export function openPublication(api: TuffkitApi, ref: VersionRef, studio: () => void) {
  const body = h('main',{});
  const tabs = h('nav',{});
  const message = h('div',{role:'status','aria-atomic':'true'});
  let saveDraft:HTMLButtonElement|undefined;
  const dirty = () => !!body.querySelector('[data-dirty="true"]');
  const close = () => {
    if (dirty() && !window.confirm('Discard unsaved Release edits?')) return false;
    dialog.close();
    return true;
  };
  const dialog = h('dialog',{class:'publication'},
    h('header',{},h('strong',{},'Release  /  ' + versionId(ref.build,ref.number)),tabs,button('Close',close)),
    message,body);
  function shortcut(event:KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && dialog.open && saveDraft?.isConnected) {
      event.preventDefault();
      if (!body.inert && !dialog.querySelector('dialog[open]')) saveDraft.click();
    }
  }
  window.addEventListener('keydown',shortcut);
  dialog.oncancel = event => { event.preventDefault(); close(); };
  let previewToken:string|undefined;
  function discardPreview() {
    if (previewToken) void api.publication(ref,{kind:'discardAI',token:previewToken}).catch(()=>{});
    previewToken=undefined;
  }
  dialog.onclose = () => { window.removeEventListener('keydown',shortcut); discardPreview(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();

  let current: PublicationResult = {};
  let firstAI = false;
  const send = async (action: PublicationAction) => {
    const preview = body.querySelector<HTMLElement>('.pub-preview');
    const resume = action.kind === 'correct' && preview ? {
      preview:preview.scrollTop,
      fields:body.querySelector('.pub-fields')!.scrollTop,
      panel:body.querySelector<HTMLElement>('[data-panel][open]')?.dataset.panel as Panel|undefined,
      photo:[...preview.querySelectorAll('.pub-images button')].findIndex(b => b.ariaPressed === 'true'),
    } : undefined;
    dialog.setAttribute('aria-busy','true');
    body.inert = tabs.inert = true;
    message.textContent = action.kind === 'export' ? 'Exporting and validating the Release…' :
      action.kind === 'correct' ? 'Saving draft and checking the Release…' :
      action.kind === 'shoot' ? 'Shooting four new Studio photos…' :
      action.kind === 'interiors' ? 'Rendering interior views…' :
      action.kind === 'planAI' ? 'Planning, rendering and reviewing new Explore views…' :
      action.kind === 'ai' ? 'OpenAI is reviewing the draft and images…' :
      action.kind === 'prepare' && firstAI ? 'Preparing a new Release with OpenAI…' :
      action.kind === 'prepare' ? 'Preparing the draft and Studio gallery…' : 'Checking ' + ref.build + '…';
    try {
      const result = await api.publication(ref,action);
      if (action.kind === 'export' && result.message) {
        message.replaceChildren(h('strong',{class:'pub-exported'},'Export complete'),result.message);
      } else {
        message.textContent = result.message ?? '';
      }
      message.scrollTop = 0;
      if (result.review) {
        if (action.kind==='applyAI') previewToken=undefined;
        current = result;
        show('Review',resume);
        if (action.kind === 'correct' && !result.message) message.textContent = result.review.errors.length ?
          'Draft saved. Resolve the remaining checks before approval.' : 'Draft saved and rechecked.';
      }
      return result;
    } catch (e) {
      message.textContent = (e as Error).message;
      return undefined;
    } finally {
      body.inert = tabs.inert = false;
      dialog.removeAttribute('aria-busy');
    }
  };

  async function prepare(draft?:Draft, chooseJar=false) {
    const previous = chooseJar ? {message:message.textContent,nodes:[...body.childNodes]} : undefined;
    body.replaceChildren(h('div',{class:'pub-loading'},
      h('div',{class:'pub-label'},'Private draft'),
      h('h2',{},'Preparing ' + ref.build),
      h('p',{},'Kit checks this Version, counts materials and prepares Studio photos and interior views. Rendering can take a minute.'),
      firstAI && h('p',{},'Up to two paid requests for tour planning, copy and image review.'),
      h('progress',{}),h('p',{class:'hint'},'Your existing edits are kept. Nothing is published.')));
    const result = await send({kind:'prepare',switchFrom:draft?.number,chooseJar});
    if (result?.review) return;
    if (result?.canceled && previous) {
      message.textContent = previous.message;
      body.replaceChildren(...previous.nodes);
      return;
    }
    const retry = button('Try again',() => void prepare(draft),true);
    if (!result?.clientNeeded) {
      body.replaceChildren(h('h2',{},'Kit couldn’t prepare this Release'),retry);
      return;
    }
    body.replaceChildren(h('h2',{},'Find ' + result.clientNeeded),
      h('p',{},'Kit reads textures and recipes from the Minecraft game file (.jar) to make Studio photos and count materials.'),
      h('p',{},'Install this version in your launcher and try again, or choose its client .jar file if it’s already installed elsewhere.'),
      row(retry,button('Choose game file',() => void prepare(draft,true))));
  }

  function advancedEditor(review:Review,field:'writing'|'materials') {
    return button('Edit JSON',() => {
      if (dirty()) { message.textContent = 'Save or discard your edits first.'; return; }
      const text = h('textarea',{'aria-label':field,spellcheck:false});
      text.value = JSON.stringify(field === 'writing' ? review.writing : review.options,null,2);
      text.oninput = () => { text.dataset.dirty = 'true'; };
      body.replaceChildren(row(button('Save and recheck',() => {
        try { void send({kind:'correct',field,token:review.editToken,value:JSON.parse(text.value)}); }
        catch (e) { message.textContent = (e as Error).message; }
      },true),button('Discard edits',() => show('Review'))),text);
      body.scrollTop = 0;
    });
  }

  function approval(review:Review, edit:(panel:Panel)=>void) {
    if (review.errors.length) {
      const section = h('section',{class:'pub-checks pub-blocked'},
        h('h3',{},'Resolve before approval'),
        h('p',{},'The editor checklist opens once these issues are fixed.'));
      const needs = new Set<Panel>();
      const issues = new Set<string>();
      let gallery = !!review.galleryErrors.length;
      for (const error of review.errors.flatMap(e => e.split('\n'))) {
        if (/^\/credits\b|^Invalid source URL/.test(error)) needs.add('credits');
        if (/^\/usage\b|^Technical Builds|^Record what remains/.test(error)) needs.add('usage');
        if (/^\/explore\b/.test(error)) needs.add('explore');
        if (/^\/(title|summary|category|archetypes|assumptions)\b/.test(error)) needs.add('details');
        if (/^\/gallery\b/.test(error)) gallery = true;
        if (error.startsWith('Resolve before approval')) needs.add('questions');
        if (/^\/credits (must NOT have fewer|must have at least)/.test(error)) issues.add('Add a creator credit.');
        else if (/^\/credits\/\d+\/(creator|contribution) must match/.test(error))
          issues.add('Each credit needs a creator and a contribution.');
        else issues.add(error.replace(/^Resolve before approval — /,''));
      }
      const actions = h('div',{class:'pub-tools'});
      const labels = {credits:'Edit credits',questions:'Resolve questions',details:'Edit details',usage:'Edit Usage',explore:'Edit Explore'};
      for (const panel of needs) actions.append(button(labels[panel],() => edit(panel)));
      if (gallery) actions.append(button('Edit gallery',() => show('Gallery')));
      if (review.materialErrors.length) {
        actions.append(button('Edit materials',() => show('Materials')),
          button('Fill missing choices',() => void send({kind:'suggestMaterials',token:review.editToken})));
      }
      section.append(h('ul',{},...[...issues].map(issue => h('li',{},issue))),actions);
      return section;
    }
    const section = h('section',{class:'pub-checks'},h('h3',{},'Editor review'));
    const checks = review.checks.map(label => {
      const input = h('input',{type:'checkbox',checked:review.approved,disabled:review.approved});
      section.append(h('label',{},input,label));
      return input;
    });
    const approve = button('Approve revision ' + review.manifest.revision,() =>
      void send({kind:'approve',token:review.token,checked:review.checks}),true);
    const progress = h('span',{role:'status',class:'hint'});
    function refresh() {
      const remaining = checks.filter(c => !c.checked).length;
      approve.disabled = remaining > 0;
      progress.textContent = remaining ? remaining + ' of ' + checks.length + ' left to confirm' : 'All checks confirmed';
    }
    section.onchange = refresh;
    refresh();
    section.append(review.approved ? button('Export approved directory',() => void send({kind:'export'}),true) : row(approve,progress));
    return section;
  }

  async function suggest(review:Review,images:Record<string,string>,plan=false) {
    const result = await send({kind:plan ? 'planAI' : 'ai',token:review.token});
    if (!result?.proposal) return;
    previewToken=result.proposal.token;
    if (!dialog.open) return discardPreview();
    const {writing,gallery,token,views} = result.proposal;
    const proposed = structuredClone(review);
    proposed.writing = writing;
    Object.assign(proposed.manifest,writing.page);
    images={...images};
    for (const [id,view] of Object.entries(views ?? {})) {
      const file='illustration-'+id+'.png';
      proposed.manifest.assets[id]={kind:'illustration',file,alt:view.alt,bytes:0,sha256:''};
      images[file]=view.image;
    }
    proposed.manifest.gallery.photos = gallery.photos.map(photo => {
      proposed.manifest.assets[photo.id]!.alt = photo.alt;
      return photo.id;
    });
    const actions = row(button('Apply AI edits',() => void send({kind:'applyAI',token}),true),
      button('Keep current draft',() => { discardPreview(); message.textContent = ''; show('Review'); }));
    const intro = h('div',{class:'pub-intro'},h('div',{class:'pub-label'},'AI preview · ' + writing.page.category),
      h('h2',{},writing.page.title),h('p',{},writing.page.summary),
      h('h3',{},'Material assumptions'),h('p',{},writing.page.assumptions),
      ...writing.evidence.questions.map(q => h('p',{class:'warn'},q)),
      h('p',{class:'hint'},views ? 'Applying replaces Explore, its markers and any linked Usage image, and updates the displayed copy and gallery order. Previous illustration plans are backed up locally.' : 'Applying replaces the displayed copy, gallery order and photo descriptions. Your counts, credits, marker positions and verification stay in place.'),
      actions);
    tabs.replaceChildren();
    body.replaceChildren(gallery.photos.length ? h('div',{class:'pub-overview'},intro,
      filmstrip(proposed,images,proposed.manifest.gallery.photos)) : intro,
      page(writing.page,proposed.manifest.assets,images));
    body.scrollTop = 0;
  }

  function show(tab:string,resume?:{preview:number;fields:number;panel?:Panel;photo:number}) {
    const {review,images = {},draft} = current;
    if (!review) return;
    body.scrollTop = 0;
    tabs.replaceChildren(...['Review','Gallery','Materials','Source'].map(name => {
      const item = button(name,() => {
        if (dirty()) { message.textContent = 'Save or discard your edits first.'; return; }
        message.textContent = '';
        show(name);
      });
      item.setAttribute('aria-pressed',String(name===tab));
      return item;
    }));
    if (tab === 'Source') {
      body.replaceChildren(h('h2',{},'Pinned source'),h('code',{},draft?.schematic.file + ' · ' + draft?.schematic.sha256),
        row(button('Open draft folder',() => void send({kind:'folder'})),
          button('Choose matching client',() => void send({kind:'prepare',chooseJar:true}))),
        details('Version and client',draft),details('Full player manifest',review.manifest));
      return;
    }
    if (tab === 'Gallery') {
      body.replaceChildren();
      void send({kind:'gallery'}).then(result => {
        const state = result?.gallery;
        if (!state) return;
        const location = h('select',{'aria-label':'Photo landscape'},...Object.entries(landscapes).map(([value,label]) =>
          h('option',{value,selected:state.landscape === label.toLowerCase().replaceAll(' ','-')},label)));
        const light = h('select',{'aria-label':'Lighting'},h('option',{value:'auto'},'Match each view'),
          ...Object.keys(lighting).map(value => h('option',{value},value)));
        const environment = checkedEnvironment(state.recipe ?? {});
        if (state.recipe) light.value = state.recipe.light;
        const options = environmentControls(() => environment, patch => Object.assign(environment, patch));
        options.refresh();
        const shoot = button('Shoot four photos',() => {
          if (dirty()) { message.textContent = 'Save or discard your gallery edits first.'; return; }
          if (state.photos.length && !window.confirm('Replace the gallery order, IDs and descriptions with four new photos? All existing PNGs stay in Studio.')) return;
          void send({kind:'shoot',token:state.token,scene:{...environment,landscape:location.value as Photo['landscape'],light:light.value as Photo['light']|'auto'}});
        },true);
        body.append(h('h2',{},'Studio shoot'),row(h('label',{},'Landscape ',location),h('label',{},'Light ',light),shoot,
          button('Open Studio',() => { if (close()) studio(); })),
          options.element, galleryEditor(state,async edits => {
            if (!await send({kind:'photos',edits})) throw Error(message.textContent ?? 'Could not save.');
          }),row(button('Discard gallery edits',() => show('Gallery'))));
      });
      return;
    }
    if (tab === 'Materials') {
      const form = materialsForm(review,value => void send({kind:'correct',field:'materials',token:review.editToken,value}),
        () => show('Review'));
      form.querySelector('.pub-actions')!.append(button('Fill missing choices',() => {
        if (dirty()) { message.textContent = 'Save or discard edits before filling missing choices.'; return; }
        void send({kind:'suggestMaterials',token:review.editToken});
      }));
      body.replaceChildren(form,row(advancedEditor(review,'materials')),checklist(review,images));
      return;
    }
    const m = review.manifest, s = m.schematic;
    const questions = review.writing.evidence.questions;
    const missingCredit = !m.credits.some(c => c.creator.trim() && c.contribution.trim());
    const photos = m.gallery.photos.filter(id => images[m.assets[id]?.file ?? '']);
    const writing = structuredClone(review.writing);
    const assets = {...review.illustrations,...m.assets};
    const final = approval(review,panel => editor.open(panel));
    const ready = !review.errors.length;
    const savedState = review.approved ? 'Approved' : ready ? 'Ready for review' : 'Draft';
    const preview = h('article',{class:'pub-preview','aria-label':'Player preview'});
    const heading = h('div',{class:'pub-intro'});
    const pictures = new Map<string,HTMLImageElement>();
    const sections = h('div');
    const tools = h('div',{class:'pub-tools'});
    const state = h('div',{class:'pub-label'});
    const checks = h('div',{class:'pub-tools'});
    const ingredients = h('details',{},h('summary',{},'Materials and raw ingredients'),checklist(review,images));
    const assumptions = ingredients.querySelector('p')!;
    const reveal = (panel:Panel,index?:number) => {
      const target = index !== undefined ? sections.querySelectorAll('.pub-explore')[index]
        : sections.querySelector('[data-section="'+panel+'"]');
      if (target) target.scrollIntoView({block:'start'});
      else preview.scrollTop = 0;
    };
    const editor = pageEditor(review,writing,advancedEditor(review,'writing'),
      () => void send({kind:'correct',field:'writing',token:review.editToken,value:writing}),
      () => { message.textContent = ''; show('Review'); },render,reveal,resume?.panel);
    saveDraft = editor.submit;
    const gallery = button('Edit gallery',() => show('Gallery'));
    const materials = button('Edit materials',() => show('Materials'));
    const facts = h('p',{class:'pub-meta'},s.version + '  ·  Java ' + s.java + '  ·  ' + [s.width,s.height,s.depth].join(' × ') +
      '  ·  ' + s.blocks.toLocaleString() + ' blocks  ·  ' + (Object.keys(review.raw).length ?
        Object.keys(review.raw).length + ' raw ingredients' : 'Raw ingredients pending'));
    function render(edited:boolean) {
      const p = writing.page;
      state.textContent = (edited ? 'Unsaved draft' : savedState) +
        '  /  Revision ' + m.revision;
      const types = p.archetypes.map(type => type === 'technical' ? 'Technical' : 'Architectural');
      const links = h('div',{class:'pub-tools'},
        p.explore?.length ? button('Explore',() => reveal('explore')) : undefined,
        p.usage && button('Usage',() => reveal('usage')),
        button('Credits',() => reveal('credits')));
      heading.replaceChildren(h('div',{class:'pub-meta'},[p.category,...types].filter(Boolean).join(' / ')),
        h('h2',{},p.title || 'Untitled Build'),h('p',{},p.summary),facts,
        h('div',{class:'pub-tools'},button('Edit details',() => editor.open('details')),gallery),links);
      const verificationOpen = sections.querySelector('details')?.open;
      sections.replaceChildren(page(p,assets,images,editor,pictures));
      if (verificationOpen) sections.querySelector('details')?.setAttribute('open','');
      assumptions.textContent = p.assumptions ?? '';
      // Approval, AI and other editors always act on the last checked draft.
      final.hidden = checks.hidden = tools.hidden = edited;
      materials.disabled = gallery.disabled = edited;
      if (edited) message.textContent = '';
    }

    if (ready) checks.append(button(review.approved ? 'Go to export' : 'Review and approve',() => final.scrollIntoView()));
    else {
      if (missingCredit) checks.append(button('Add creator',() => editor.open('credits')));
      if (questions.length) checks.append(button('Resolve questions · '+questions.length,() => editor.open('questions')));
      checks.append(button('View blockers',() => final.scrollIntoView()));
    }
    if (!review.approved && review.writing.autoExplore!==false && !m.usage?.illustration && !writing.hidden?.usage?.illustration &&
        m.explore?.length && m.explore.every(f=>['floor-plan','upper-plan'].includes(f.asset) && m.assets[f.asset]?.kind==='illustration')) {
      tools.append(button('Replace floor plans',()=>{
        if (window.confirm('Replace the overhead views, Explore captions and markers with new interior views? Kit keeps a private backup. Usage and the gallery stay intact.'))
          void send({kind:'interiors',token:review.editToken});
      }));
    }
    tools.append(button('Recheck',() => void send({kind:'review'})),
      button('Copy agent prompt',() => void send({kind:'prompt'})));
    if (current.ai?.configured && !review.approved) {
      tools.append(button('Preview AI edits',() => void suggest(review,images)),
        button('Preview AI tour',() => void suggest(review,images,true)),
        h('p',{class:'hint'},'AI edits uses one paid request. AI tour uses up to two and replaces Explore. Recheck is local.'));
    }
    preview.append(h('div',{class:'pub-heading'},state,checks),
      photos.length ? h('div',{class:'pub-hero'},heading,filmstrip(review,images,photos)) :
        h('div',{},heading,h('p',{class:'warn'},'Choose photos or retry the Studio shoot in Gallery.')),
      sections,h('div',{class:'pub-heading'},h('h2',{},'Materials'),materials),ingredients,
      details('Private evidence and open questions',{...review.writing.evidence,files:review.sources}),
      ...(review.changes.length && review.changes[0] !== 'First review of this Build.' ? [details('Changes since approval',review.changes)] : []),
      ...review.suggestions.map(t => h('p',{class:'hint'},t)),tools,final);
    render(false);
    body.replaceChildren(h('div',{class:'pub-workbench'},preview,editor.root));
    if (resume) {
      preview.querySelectorAll<HTMLButtonElement>('.pub-images button')[resume.photo]?.click();
      requestAnimationFrame(() => {
        preview.scrollTop = resume.preview;
        editor.fields.scrollTop = resume.fields;
      });
    }
  }

  void send({kind:'status'}).then(result => {
    if (!result || !dialog.open) return;
    const draft = result.draft;
    firstAI = !draft && !!result.ai?.automatic;
    if (!draft || draft.number === ref.number) { void prepare(draft); return; }
    body.replaceChildren(h('h2',{},'Change the release Version?'),
      h('p',{},'This Build has a draft for ' + draft.schematic.version + '. Kit will keep its edits and flag anything that needs rechecking.'),
      row(button('Keep current draft',close),button('Prepare selected Version',() => void prepare(draft),true)));
  });
}
