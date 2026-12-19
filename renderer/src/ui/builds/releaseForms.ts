import type { Review } from '../../node/publication/review.ts';
import type { Page } from '../../node/publication/guidance.ts';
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

export function releaseForm(review:Review, section:'writing'|'materials', save:(value:unknown)=>void, cancel:()=>void) {
  const writing = structuredClone(review.writing);
  const options = structuredClone(review.options);
  const {page,evidence} = writing;
  const root = h('div',{class:'pub-form'});
  const form = h('div');
  const dirty = () => { root.dataset.dirty = 'true'; };
  const submit = action('Save and recheck',() => save(section === 'writing' ? writing : options));
  submit.className = 'cta';
  root.oninput = dirty;
  root.append(h('div',{class:'pub-actions'},submit,action('Discard edits',cancel)),form);

  function add(label:string, run:()=>void) {
    return action(label,() => { run(); dirty(); draw(); });
  }

  function draw() {
    form.replaceChildren();
    if (section === 'materials') {
      form.append(h('h2',{},'Gather and craft'),h('p',{},'Raw ingredients stop at these items. Change the list with comma-separated Minecraft item names.'),
        field('Gather directly',(options.bases ?? []).join(', '),v => {
          options.bases = v.split(',').map(id => id.trim()).filter(Boolean);
        },true));
      for (const values of [options.substitutions,options.choices]) {
        if (!values || !Object.keys(values).length) continue;
        form.append(h('h3',{},values === options.choices ? 'Crafting recipes' : 'Ingredient choices'));
        const grid = h('div',{class:'pub-grid'});
        for (const [key,value] of Object.entries(values))
          grid.append(field(key,value,v => { values[key] = v.trim(); }));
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
      return;
    }
    form.append(h('h2',{},'Player page'),
      h('div',{class:'pub-grid'},field('Title',page.title,v => {page.title=v;}),field('Category',page.category,v => {page.category=v;})),
      field('Summary',page.summary,v => {page.summary=v;},true));
    for (const type of ['architectural','technical'] as const) {
      const choice = h('input',{type:'checkbox',checked:page.archetypes.includes(type)});
      choice.onchange = () => {
        page.archetypes = page.archetypes.filter(t => t !== type);
        if (choice.checked) page.archetypes.push(type);
        if (type === 'architectural' && choice.checked && !page.explore) writing.autoExplore = true;
        if (type === 'technical' && choice.checked) {
          const usage:NonNullable<Page['usage']> = page.usage ??= {text:''};
          usage.verification ??= {inGame:'pending',summary:'Gameplay pending',evidence:'Operation has not been verified in game.'};
          evidence.gaps ||= usage.verification.evidence;
          draw();
        }
      };
      form.append(h('label',{class:'pub-choice'},choice,type === 'technical' ? ' Technical' : ' Architectural'));
    }
    form.append(h('h3',{},'Credits'));
    const credits = page.credits;
    if (!credits.length) credits.push({creator:'',contribution:'Design and build'});
    credits.forEach((credit,i) => {
      form.append(h('div',{class:'pub-grid'},
        field('Creator',credit.creator,v => {credit.creator=v;}),
        field('Contribution',credit.contribution,v => {credit.contribution=v;}),
        field('Source URL (optional)',credit.url ?? '',v => { if (v) credit.url=v; else delete credit.url; }),
        credits.length > 1 && add('Remove credit',() => credits.splice(i,1))));
    });
    form.append(add('Add credit',() => credits.push({creator:'',contribution:''})));
    const usage = page.usage;
    form.append(h('h3',{},'Usage'));
    if (usage) {
      form.append(field('How it works and essential tips',usage.text,v => {usage.text=v;},true),
        field('Player note (optional)',usage.note ?? '',v => {if (v) usage.note=v; else delete usage.note;}));
      for (const [i,task] of (usage.tasks ?? []).entries()) {
        form.append(field('Task title',task.title,v => {task.title=v;}));
        for (const [j,step] of task.steps.entries()) {
          form.append(field('Step '+(j+1),step,v => {task.steps[j]=v;},true));
          if (task.steps.length>1) form.append(add('Remove step',()=>task.steps.splice(j,1)));
        }
        form.append(add('Add step',()=>task.steps.push('')),add('Remove task',()=>{
          usage.tasks!.splice(i,1);
          if (!usage.tasks!.length) delete usage.tasks;
        }));
      }
      form.append(add('Add task',()=> (usage.tasks ??= []).push({title:'',steps:['']})));
      const reference=usage.illustration;
      if (reference || page.explore?.length) {
        const choices=new Map(page.explore?.map(f=>[f.asset,f.title]));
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
        form.append(h('label',{class:'pub-field'},'Usage image',select));
        if (reference) form.append(field('Image label',reference.label,v=>{reference.label=v;}));
      }
      const verification = usage.verification;
      if (verification) form.append(field('Verification summary',verification.summary,v => {verification.summary=v;}),
        field('What was checked',verification.evidence,v => {verification.evidence=v;},true),
        field('Still untested (private)',evidence.gaps,v => {evidence.gaps=v;}));
    } else form.append(add('Add instructions',() => { page.usage={text:''}; }));
    form.append(field('Material assumptions',page.assumptions ?? '',v => {if (v) page.assumptions=v; else delete page.assumptions;},true));
    form.append(h('h3',{},'Explore'));
    for (const feature of page.explore ?? []) {
      const isPhoto = review.manifest.assets[feature.asset]?.kind !== 'illustration';
      if (isPhoto) {
        const select = h('select',{'aria-label':'Tour photo'},
          ...[...new Set([feature.asset,...review.manifest.gallery.photos])].map(id => h('option',{value:id},id)));
        select.onchange = () => { feature.asset = select.value; dirty(); draw(); };
        form.append(h('div',{class:'pub-row'},select,add('Remove from Explore',() => {
          page.explore = page.explore!.filter(f => f !== feature);
          if (!page.explore.length) {
            delete page.explore;
            writing.autoExplore = false;
          }
        })));
      } else form.append(h('div',{class:'pub-label'},feature.asset));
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
    const photos = review.manifest.gallery.photos.filter(id => !page.explore?.some(f => f.asset === id));
    if (photos.length) {
      const select = h('select',{'aria-label':'Explore photo'},...photos.map(id => h('option',{value:id},id)));
      form.append(h('div',{class:'pub-row'},select,add('Add photo to Explore',() => {
        const asset = select.value;
        (page.explore ??= []).push({name:'Explore',title:page.title,text:review.manifest.assets[asset]?.alt ?? '',asset});
      })));
    }
    for (const [id,asset] of Object.entries(review.manifest.assets)) {
      if (asset.kind !== 'illustration' || page.explore?.some(f => f.asset === id) || usage?.illustration?.asset === id) continue;
      form.append(h('p',{},asset.alt),add('Add ' + id + ' to tour',() => {
        (page.explore ??= []).push({name:'Explore',title:id[0]!.toUpperCase() + id.slice(1).replaceAll('-',' '),text:asset.alt,asset:id});
      }));
    }
    if (review.writing.evidence.questions.length) form.append(h('h3',{},'Mark resolved after updating the page'));
    for (const question of review.writing.evidence.questions) {
      const done = h('input',{type:'checkbox',checked:!evidence.questions.includes(question)});
      done.onchange = () => {
        if (done.checked) evidence.questions = evidence.questions.filter(q => q !== question);
        else evidence.questions.push(question);
      };
      form.append(h('label',{class:'pub-answer'},done,question));
    }
  }
  draw();
  return root;
}
