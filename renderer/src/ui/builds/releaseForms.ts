import type { Review } from '../../node/publication/review.ts';
import type { Writing } from '../../node/publication/guidance.ts';
import { usageQuestion } from '../../node/publication/playerGuide.ts';
import { hideExplore, setPageType, setUsage, showExplore } from './releaseSections.ts';
import { h } from '../dom.ts';

function field(label:string, value:string, set:(value:string)=>void, multiline=false) {
  const control = multiline ? h('textarea',{rows:'3'}) : h('input',{type:'text'});
  control.setAttribute('aria-label',label);
  control.value = value;
  control.oninput = () => set(control.value);
  return h('label',{class:'pub-field'},label,control);
}

function action(label:string, run:()=>void) {
  const b = h('button',{type:'button'},label);
  b.onclick = run;
  return b;
}

export function materialsForm(review:Review, save:(value:unknown)=>void, cancel:()=>void) {
  const options = structuredClone(review.options);
  if (review.report.automaticBases.length)
    options.bases = [...options.bases ?? [],...review.report.automaticBases];
  const root = h('div',{class:'pub-form'});
  const form = h('div');
  const dirty = () => { root.dataset.dirty = 'true'; };
  const submit = action('Save and recheck',() => save(options));
  submit.className = 'cta';
  root.oninput = dirty;
  root.append(h('div',{class:'pub-actions'},submit,action('Discard edits',cancel)),form);

  function add(label:string, run:()=>void) {
    return action(label,() => { run(); dirty(); draw(); });
  }

  function draw() {
    form.replaceChildren();
    const {recipeChoices} = review.report;
    const gathering = field('Gather directly',(options.bases ?? []).join(', '),v => {
      options.bases = v.split(',').map(id => id.trim()).filter(Boolean);
    },true);
    form.append(h('h2',{},'Gather and craft'),
      h('p',{},'Kit lists dyes and items without a clear recipe directly in Raw Ingredients. Use commas to separate item names.'),gathering);
    const recipes = new Set([...Object.keys(recipeChoices),...Object.keys(options.choices ?? {})]);
    if (recipes.size) {
      form.append(h('h3',{},'Optional recipes'));
      const grid = h('div',{class:'pub-grid'});
      for (const id of recipes) {
        const names = recipeChoices[id];
        const selected = options.choices?.[id] ?? (names?.length === 1 && !options.bases?.includes(id) ? names[0]! : '');
        if (!names) {
          grid.append(field(id,selected,v => { options.choices![id] = v.trim(); }));
          continue;
        }
        const select = h('select',{'aria-label':id},
          h('option',{value:''},'Gather directly'),
          !!selected && !names.includes(selected) && h('option',{value:selected},selected+' (unavailable)'),
          ...names.map(name => h('option',{value:name},name.replaceAll('_',' '))));
        select.value = selected;
        select.onchange = () => {
          if (select.value) {
            (options.choices ??= {})[id] = select.value;
            if (options.bases) options.bases = options.bases.filter(item => item !== id);
          } else {
            if (options.choices) delete options.choices[id];
            if (!options.bases?.includes(id)) (options.bases ??= []).push(id);
          }
          gathering.querySelector('textarea')!.value = (options.bases ?? []).join(', ');
          dirty();
        };
        grid.append(h('label',{class:'pub-field'},id.replaceAll('_',' '),select));
      }
      form.append(grid);
    }
    const substitutions = options.substitutions;
    if (substitutions && Object.keys(substitutions).length) {
      form.append(h('h3',{},'Ingredient choices'));
      const grid = h('div',{class:'pub-grid'});
      for (const [key,value] of Object.entries(substitutions))
        grid.append(field(key,value,v => { substitutions[key] = v.trim(); }));
      form.append(grid);
    }
    form.append(h('h3',{},'Starting supplies'),h('p',{},'Use a final total to correct a count or include an extra item. Set it to zero to omit the item.'));
    for (const [i,item] of (options.setup ?? []).entries()) {
      form.append(h('div',{class:'pub-grid'},
        field('Item',item.id,v => { item.id = v.trim(); }),
        field(item.kind === 'correct' ? 'Final total' : 'Extra quantity',String(item.quantity),v => { item.quantity = Number(v); }),
        field('Reason',item.reason,v => { item.reason = v; }),
        add('Remove item',() => options.setup!.splice(i,1))));
    }
    form.append(add('Add supply',() => { (options.setup ??= []).push({kind:'correct',id:'',quantity:1,reason:''}); }));
    if (options.setup?.length || Object.keys(options.placements ?? {}).length) {
      const verified = h('input',{type:'checkbox',checked:options.sha256 === review.manifest.schematic.sha256});
      verified.onchange = () => { options.sha256 = verified.checked ? review.manifest.schematic.sha256 : undefined; };
      form.append(h('label',{class:'pub-answer'},verified,' I checked setup and placements against this Version.'));
    }
  }
  draw();
  return root;
}

export type Panel = 'details' | 'explore' | 'usage' | 'credits' | 'questions';

export function pageEditor(review:Review, writing:Writing, advanced:HTMLButtonElement,
  save:()=>void, discard:()=>void, changed:(dirty:boolean)=>void, reveal:(panel:Panel,index?:number)=>void,
  active:Panel = 'details') {
  const {page,evidence} = writing;
  const original = JSON.stringify(writing);
  const assets = {...review.illustrations,...review.manifest.assets};
  const questions = new Set(evidence.questions);
  const submit = action('Save draft',save);
  submit.className = 'cta';
  submit.title = 'Save and recheck (Ctrl+S)';
  const reset = action('Discard edits',discard);
  const status = h('span',{role:'status'},'Saved');
  const fields = h('div',{class:'pub-fields'});
  const root = h('aside',{class:'pub-editor','aria-label':'Edit page'},fields,
    h('div',{class:'pub-save'},status,reset,submit));

  function dirty() {
    const edited = JSON.stringify(writing) !== original;
    root.dataset.dirty = String(edited);
    status.textContent = edited ? 'Unsaved' : 'Saved';
    submit.disabled = reset.disabled = !edited;
    advanced.disabled = edited;
    changed(edited);
  }
  submit.disabled = reset.disabled = true;
  fields.oninput = event => {
    if (event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLInputElement && event.target.type === 'text')) dirty();
  };
  fields.onchange = event => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'checkbox') dirty();
  };

  function open(panel:Panel,index?:number) {
    active = panel;
    const group = fields.querySelector<HTMLDetailsElement>('[data-panel="'+panel+'"]')!;
    group.open = true;
    const target = index === undefined ? group : group.querySelectorAll<HTMLElement>('.pub-feature')[index] ?? group;
    target.scrollIntoView({block:'start'});
    target.querySelector<HTMLInputElement>('input, textarea')?.focus({preventScroll:true});
    reveal(panel,index);
  }

  function update(run:()=>void, panel?:Panel) {
    run();
    dirty();
    draw();
    if (panel) open(panel);
  }
  function add(label:string, run:()=>void) {
    return action(label,() => update(run));
  }
  function remove(panel:'explore'|'usage') {
    update(() => panel === 'explore' ? hideExplore(writing) : setUsage(writing,false));
    fields.querySelector<HTMLButtonElement>('[data-toggle="'+panel+'"]')?.focus();
  }
  function featureFor(asset:string) {
    return {name:'Explore',title:page.title,text:assets[asset]?.alt ?? '',asset};
  }

  function draw() {
    const technical = page.archetypes.includes('technical');
    const architectural = page.archetypes.includes('architectural');
    const type = technical && architectural ? 'both' : technical ? 'technical' : architectural ? 'architectural' : undefined;
    const types = h('div',{class:'segmented','aria-label':'Page type',role:'group'});
    for (const value of ['architectural','technical','both'] as const) {
      const choice = action(value === 'both' ? 'Both' : value === 'technical' ? 'Technical' : 'Architectural',() => {
        if (type !== value) update(() => setPageType(writing,value),value === 'architectural' ? 'details' : 'usage');
      });
      choice.setAttribute('aria-pressed',String(type === value));
      types.append(choice);
    }
    const first = Object.keys(assets)[0];
    const sections = h('div',{class:'pub-switches'});
    for (const panel of ['explore','usage'] as const) {
      const visible = panel === 'explore' ? !!page.explore?.length : !!page.usage;
      const name = panel === 'explore' ? 'Explore' : 'Usage';
      const toggle = action(name,() => {
        if (visible) remove(panel);
        else update(() => panel === 'explore' ? showExplore(writing,first ? featureFor(first) : undefined)
          : setUsage(writing,true),panel);
      });
      toggle.setAttribute('role','switch');
      toggle.dataset.toggle = panel;
      toggle.setAttribute('aria-checked',String(visible));
      toggle.disabled = panel === 'explore' && !visible && !first && !writing.hidden?.explore?.length;
      toggle.title = toggle.disabled ? 'Add a photo in Gallery first' : visible ? 'Hide '+name : 'Show '+name;
      sections.append(toggle);
    }
    fields.replaceChildren(h('div',{class:'pub-type'},h('div',{class:'pub-label'},'Page type'),types,sections,
      h('p',{class:'hint'},technical ? 'Architectural hides Usage. You can restore it anytime.' :
        'Hidden sections stay in your private draft.')));
    const group = (id:Panel,label:string) => {
      const body = h('div',{class:'pub-panel'});
      const summary = h('summary',{},label);
      const container = h('details',{'data-panel':id,name:'release-panel',open:active === id},summary,body);
      summary.onclick = event => {
        event.preventDefault();
        if (container.open) container.open = false;
        else open(id);
      };
      fields.append(container);
      return body;
    };
    const info = group('details','Page details');
    info.append(field('Title',page.title,v => {page.title=v;}),field('Category',page.category,v => {page.category=v;}),
      field('Summary',page.summary,v => {page.summary=v;},true),
      field('Material assumptions',page.assumptions ?? '',v => {if (v) page.assumptions=v; else delete page.assumptions;},true));

    const tour = group('explore','Explore' + (page.explore?.length ? ' · ' + page.explore.length : ''));
    if (writing.hidden?.explore?.length && !page.explore?.length) {
      tour.append(action('Restore Explore',() => update(() => showExplore(writing),'explore')));
    } else {
      for (const [i,feature] of (page.explore ?? []).entries()) {
        const form = h('div',{class:'pub-feature'});
        tour.append(form);
        const move = (step:number) => {
          const list = page.explore!;
          list.splice(i,1);
          list.splice(i+step,0,feature);
        };
        const controls = h('div',{class:'pub-tools'},h('strong',{},'View '+(i+1)),
          i > 0 && add('Move up',() => move(-1)),
          i+1 < page.explore!.length && add('Move down',() => move(1)),
          add('Remove',() => {
            if (page.explore!.length === 1) hideExplore(writing);
            else page.explore!.splice(i,1);
          }));
        form.append(controls);
        if (assets[feature.asset]?.kind === 'illustration') form.append(h('p',{class:'hint'},feature.asset));
        else {
          const select = h('select',{'aria-label':'Tour photo'},
            ...[...new Set([feature.asset,...review.manifest.gallery.photos])].map(id => h('option',{value:id},id)));
          select.onchange = () => update(() => { feature.asset = select.value; });
          form.append(select);
        }
        form.append(field('Section',feature.name,v => {feature.name=v;}),
          field('Heading',feature.title,v => {feature.title=v;}),field('Caption',feature.text,v => {feature.text=v;},true));
        for (const [i,marker] of (feature.markers ?? []).entries()) {
          form.append(h('div',{class:'pub-grid'},
            field('Marker ' + (i+1),marker.title,v => {marker.title=v;}),
            field('Short detail',marker.text,v => {marker.text=v;},true),
            add('Remove marker',() => {
              feature.markers!.splice(i,1);
              if (!feature.markers!.length) delete feature.markers;
            })));
        }
      }
      const available = Object.keys(assets).filter(id => !page.explore?.some(f => f.asset === id));
      if (available.length) {
        const select = h('select',{'aria-label':'Explore image'},...available.map(id => h('option',{value:id},id)));
        tour.append(h('div',{class:'pub-tools'},select,action('Add view',() => {
          update(() => (page.explore ??= []).push(featureFor(select.value)));
          const index = page.explore!.length-1;
          open('explore',index);
        })));
      } else if (!page.explore?.length) tour.append(h('p',{class:'hint'},'Add photos in Gallery to start a tour.'));
    }

    const usage = page.usage;
    const instructions = group('usage','Usage');
    if (usage) {
      instructions.append(field('How it works and essential tips',usage.text,v => {usage.text=v;},true),
        field('Player note (optional)',usage.note ?? '',v => {if (v) usage.note=v; else delete usage.note;}));
      for (const [i,task] of (usage.tasks ?? []).entries()) {
        instructions.append(field('Task title',task.title,v => {task.title=v;}));
        for (const [j,step] of task.steps.entries()) {
          instructions.append(field('Step '+(j+1),step,v => {task.steps[j]=v;},true));
          if (task.steps.length>1) instructions.append(add('Remove step',()=>task.steps.splice(j,1)));
        }
        instructions.append(add('Add step',()=>task.steps.push('')),add('Remove task',()=>{
          usage.tasks!.splice(i,1);
          if (!usage.tasks!.length) delete usage.tasks;
        }));
      }
      instructions.append(add('Add task',()=> (usage.tasks ??= []).push({title:'',steps:['']})));
      const reference=usage.illustration;
      if (reference || Object.keys(assets).length) {
        const choices=new Map(Object.keys(assets).map(id=>[id,page.explore?.find(f=>f.asset===id)?.title || id]));
        if (reference && !choices.has(reference.asset)) choices.set(reference.asset,reference.label);
        const select=h('select',{'aria-label':'Usage image'},h('option',{value:''},'No Usage image'),
          ...[...choices].map(([id,title])=>h('option',{value:id},title)));
        select.value=reference?.asset ?? '';
        select.onchange=()=>{
          if (select.value) usage.illustration={asset:select.value,label:choices.get(select.value)!};
          else delete usage.illustration;
          dirty();
          draw();
        };
        instructions.append(h('label',{class:'pub-field'},'Usage image',select));
        if (reference) instructions.append(field('Image label',reference.label,v=>{reference.label=v;}));
      }
      const verification = usage.verification;
      if (verification) instructions.append(field('Verification summary',verification.summary,v => {verification.summary=v;}),
        field('What was checked',verification.evidence,v => {verification.evidence=v;},true),
        field('Still untested (private)',evidence.gaps,v => {evidence.gaps=v;}));
    } else instructions.append(action(writing.hidden?.usage ? 'Restore Usage' : 'Add instructions',
      () => update(() => setUsage(writing,true),'usage')));

    const form = group('credits','Credits');
    const credits = page.credits;
    const rows = credits.length ? credits : [{creator:'',contribution:'Design and build',url:undefined}];
    rows.forEach((credit,i) => {
      const row = h('div',{},
        field('Creator',credit.creator,v => {credit.creator=v;}),
        field('Contribution',credit.contribution,v => {credit.contribution=v;}),
        field('Source URL (optional)',credit.url ?? '',v => { if (v) credit.url=v; else delete credit.url; }),
        credits.length > 1 && add('Remove credit',() => credits.splice(i,1)));
      row.oninput = () => { if (!credits.length) credits.push(credit); };
      form.append(row);
    });
    form.append(add('Add credit',() => {
      if (!credits.length) credits.push(rows[0]!);
      credits.push({creator:'',contribution:''});
    }));
    for (const item of page.incorporates ?? []) {
      form.append(h('h3',{},item.id),field('Build title',item.title,v => {item.title=v;}),
        field('Description',item.description,v => {item.description=v;},true));
    }

    for (const q of evidence.questions) questions.add(q);
    if (writing.hidden?.usageQuestion) questions.delete(usageQuestion);
    if (questions.size) {
      const answers = group('questions','Open questions');
      answers.append(h('p',{class:'hint'},'Check each question once you’ve addressed it on the page.'));
      for (const question of questions) {
        const done = h('input',{type:'checkbox',checked:!evidence.questions.includes(question)});
        done.onchange = () => {
          if (done.checked) evidence.questions = evidence.questions.filter(q => q !== question);
          else evidence.questions.push(question);
        };
        answers.append(h('label',{class:'pub-answer'},done,question));
      }
    }
    fields.append(advanced);
  }
  draw();
  return {root,fields,open,remove,submit};
}
