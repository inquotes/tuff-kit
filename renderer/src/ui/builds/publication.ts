import type { PublicationAction, PublicationResult, TuffkitApi, VersionRef } from '../../preload/api.ts';
import type { Review } from '../../node/publication/review.ts';
import type { Draft } from '../../node/publication/source.ts';
import type { Feature } from '../../node/publication/guidance.ts';
import { versionId } from '../../core/workspace/names.ts';
import { stackSummary } from '../../core/stacks.ts';
import { h } from '../dom.ts';
import { galleryEditor } from './gallery.ts';
import { checkedEnvironment } from '../../core/environment.ts';
import { environmentControls } from '../studio/environment.ts';
import { landscapes, lighting, type Photo } from '../../core/photo.ts';
import { releaseForm } from './releaseForms.ts';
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
  const content = h('section',{});
  if (m.explore?.length) content.append(h('h2',{},'Explore'));
  for (const feature of m.explore ?? []) {
    const description = h('div',{},
      feature.name !== 'Explore' && h('div',{class:'pub-label'},feature.name),
      h('h3',{},feature.title),h('p',{},feature.text));
    for (const [index,mark] of (feature.markers ?? []).entries())
      description.append(h('p',{},h('strong',{},String(index+1) + '. ' + mark.title + ' · '),mark.text));
    content.append(h('div',{class:'pub-explore'},picture(feature.asset,feature.markers),description));
  }
  const u = m.usage;
  if (u) {
    content.append(h('h3',{},'Usage'),h('p',{},u.text));
    if (u.note) content.append(h('p',{class:'warn'},u.note));
    if (u.illustration) content.append(h('p',{},u.illustration.label),picture(u.illustration.asset));
    for (const task of u.tasks ?? []) content.append(h('strong',{},task.title),h('ol',{},...task.steps.map(step => h('li',{},step))));
    const v = u.verification;
    if (v) content.append(h('details',{},h('summary',{},v.summary),h('p',{},v.evidence)));
  }
  content.append(h('h3',{},'Credits'));
  for (const c of m.credits) content.append(h('p',{},c.creator + ' · ' + c.contribution + ' ' + (c.url ?? '')));
  for (const b of m.incorporates ?? []) content.append(h('p',{},b.title + ' (' + b.id + ') · ' + b.description));
  content.append(details('Private evidence and open questions',{...review.writing.evidence, files:review.sources}));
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
  const message = h('div',{role:'status','aria-atomic':'true'});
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
  let previewToken:string|undefined;
  function discardPreview() {
    if (previewToken) void api.publication(ref,{kind:'discardAI',token:previewToken}).catch(()=>{});
    previewToken=undefined;
  }
  dialog.onclose = () => { discardPreview(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();

  let current: PublicationResult = {};
  let firstAI = false;
  const send = async (action: PublicationAction) => {
    dialog.setAttribute('aria-busy','true');
    body.inert = tabs.inert = true;
    message.textContent = action.kind === 'export' ? 'Exporting and validating the Release…' :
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
        show('Review');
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

  function edit(review:Review,field:'writing'|'materials') {
    const save = (value:unknown) => void send({kind:'correct',field,token:review.editToken,value});
    const cancel = () => show('Review');
    const form = releaseForm(review,field,save,cancel);
    if (field === 'materials') {
      form.querySelector('.pub-actions')!.append(button('Fill missing choices',() => {
        if (dirty()) { message.textContent = 'Save or discard edits before filling missing choices.'; return; }
        void send({kind:'suggestMaterials',token:review.editToken});
      }));
    }
    const advanced = button('Edit JSON',() => {
      if (dirty()) { message.textContent = 'Save or discard your edits first.'; return; }
      const text = h('textarea',{'aria-label':field,spellcheck:false});
      text.value = JSON.stringify(field === 'writing' ? review.writing : review.options,null,2);
      text.oninput = () => { text.dataset.dirty = 'true'; };
      body.replaceChildren(row(button('Save and recheck',() => {
        try { save(JSON.parse(text.value)); } catch (e) { message.textContent = (e as Error).message; }
      },true),button('Discard edits',cancel)),text);
      body.scrollTop = 0;
    });
    body.replaceChildren(form,row(advanced),field === 'materials' ? checklist(review,current.images ?? {}) :
      details('Private evidence',review.writing.evidence));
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
      page(proposed,images));
    body.scrollTop = 0;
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
    if (tab === 'Writing' || tab === 'Materials') {
      edit(review,tab === 'Writing' ? 'writing' : 'materials');
      return;
    }
    const m = review.manifest, s = m.schematic;
    const questions = review.writing.evidence.questions;
    const missingCredit = !m.credits.some(c => c.creator.trim() && c.contribution.trim());
    const photos = m.gallery.photos.filter(id => images[m.assets[id]?.file ?? '']);
    const issues = review.errors.filter(error => !error.startsWith('Resolve before approval') &&
      !(missingCredit && error.startsWith('/credits') && !error.includes('\n')));
    const next = h('div',{class:'pub-next'});
    if (missingCredit) next.append(h('p',{},'Add a creator credit.'));
    for (const question of questions) next.append(h('p',{},question));
    const unused = issues.filter(e => e.startsWith('Unused asset '));
    for (const asset of unused) next.append(h('p',{},'Add the ' + asset.slice(13) + ' illustration to the tour in Writing.'));
    if (!photos.length) next.append(h('p',{},'Choose photos or retry the Studio shoot in Gallery.'));
    if (issues.length > unused.length && photos.length) next.append(h('p',{},'There are more checks to resolve. Use the agent prompt or see the details below.'));
    const final = approval(review);
    const ready = !review.errors.length;
    const fixWriting = missingCredit || questions.length || unused.length || issues.some(e =>
      /^\/(title|category|summary|usage|credits|archetypes)|^Recheck copy|^Supply gameplay|^Technical Builds/.test(e));
    const fixGallery = !photos.length || issues.some(e => /\.png|alt text|Select photos/.test(e));
    const primary = ready ? button(review.approved ? 'Go to export' : 'Review and approve',() => final.scrollIntoView(),true)
      : fixWriting ? button('Edit writing',() => show('Writing'),true)
      : fixGallery ? button('Choose photos',() => show('Gallery'),true)
      : button('Edit materials',() => show('Materials'),true);
    const preview = page(review,images);
    if (!review.approved && review.writing.autoExplore!==false && !m.usage?.illustration &&
        m.explore?.length && m.explore.every(f=>['floor-plan','upper-plan'].includes(f.asset) && m.assets[f.asset]?.kind==='illustration')) {
      next.append(button('Replace floor plans',()=>{
        if (window.confirm('Replace the overhead views, Explore captions and markers with new interior views? Kit keeps a private backup. Usage and the gallery stay intact.'))
          void send({kind:'interiors',token:review.editToken});
      }));
    }
    const intro = h('div',{class:'pub-intro'},
      h('div',{class:'pub-label'},(review.approved ? 'Approved' : ready ? 'Ready for review' : 'Draft') + '  /  Revision ' + m.revision),
      h('h2',{},m.title || ref.build),
      h('div',{class:'pub-meta'},[m.category,...m.archetypes].join(' / ')),
      h('p',{},m.summary),
      h('p',{class:'pub-meta'},s.version + '  ·  Java ' + s.java + '  ·  ' + [s.width,s.height,s.depth].join(' × ') +
        '  ·  ' + s.blocks.toLocaleString() + ' blocks  ·  ' + photos.length + ' photos  ·  ' + Object.keys(review.raw).length + ' raw ingredients'),
      next,row(primary,...(m.explore?.length ? [button('View Explore',() => preview.scrollIntoView())] : []),
        ...(current.ai?.configured && !review.approved ? [button('Preview AI edits',() => void suggest(review,images)),
          button('Preview AI tour',() => void suggest(review,images,true))] : []),
        button('Recheck',() => void send({kind:'review'}))),
      h('p',{class:'hint'},review.approved ? 'Approved revision' : current.ai?.configured ?
        'AI edits uses one paid request and keeps your views. AI tour uses up to two to replan Explore and edit the page. Recheck is local.' : 'Enable automatic AI drafting with an OpenAI key in Settings.'),
      button('Copy agent prompt',() => void send({kind:'prompt'})),
      ...(!ready ? [details('Validation details',review.errors)] : []));
    body.replaceChildren(
      photos.length ? h('div',{class:'pub-overview'},intro,filmstrip(review,images,photos)) : intro,
      ...(review.changes.length && review.changes[0] !== 'First review of this Build.' ? [details('Changes since approval',review.changes)] : []),
      preview,h('details',{},h('summary',{},'Materials and raw ingredients'),checklist(review,images)),
      ...review.suggestions.map(t => h('p',{class:'hint'},t)),final);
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
