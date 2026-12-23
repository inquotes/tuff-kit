/** Drive the desktop workflow on a generated floor with a doorway, stopping before approval. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { litematic } from '../src/core/schematic/test-litematic.ts';

const root = await mkdtemp(join(tmpdir(),'publication-ui-'));
const dir = join(root,'builds','tile');
await mkdir(dir,{recursive:true});
const cells = new Uint8Array(27);
cells.fill(1,0,9);
cells[0] = 4;
cells[1] = 5;
cells[16] = 2;
cells[25] = 3;
await writeFile(join(dir,'tile_v001.litematic'),litematic([{
  name:'tile',position:[0,0,0],size:[3,3,3],cells,
  table:[{name:'minecraft:air'},{name:'minecraft:stone'},
    {name:'minecraft:oak_door',properties:{half:'lower',facing:'north'}},
    {name:'minecraft:oak_door',properties:{half:'upper',facing:'north'}},
    {name:'minecraft:red_concrete'},{name:'minecraft:obsidian'}],
}],{name:'Tile v001'}));
await writeFile(join(dir,'tile_v002.litematic'),litematic([{
  name:'tile',position:[0,0,0],size:[1,1,1],cells:[1],
  table:[{name:'minecraft:air'},{name:'minecraft:stone'}],
}],{name:'Tile v002',dataVersion:99999}));
const steps = [
  {click:'#settings-button'},
  {waitFor:'document.querySelector(".settings-ai")?.innerText.includes("Local drafts only")'},
  ...(process.platform === 'win32' ? [
    {eval:`(() => {
      const key = document.querySelector('.settings-ai input[type=password]');
      key.value = 'sk-' + 'x'.repeat(30);
      document.querySelector('.settings-ai button').click();
      if (key.value) throw Error('Key input was not cleared.');
    })()`},
    {waitFor:'document.querySelector(".settings-ai input[type=checkbox]").checked'},
    {click:'.settings-ai input[type=checkbox]'},
    {waitFor:'!document.querySelector(".settings-ai").inert && !document.querySelector(".settings-ai input[type=checkbox]").checked'},
    {eval:`(async () => {
      const api = window.tuffkit;
      const state = await api.releaseSettings({kind:'status'});
      if (state.automatic || !state.configured || Object.keys(state).length !== 2) throw Error('Unexpected AI settings');
      if ((await api.releaseSettings({kind:'remove'})).configured) throw Error('Test key was not removed.');
    })()`},
  ] : []),
  {click:'.modal-buttons button:not(.primary)'},
  {click:'[data-area="builds"]'},
  {waitFor:'!!document.querySelector(\'[data-build="tile"]\')'},
  {click:'[data-build="tile"]'},
  {click:'[data-key="release-2"]'},
  {waitFor:'!!document.querySelector(".publication main button:nth-child(2)")'},
  {dialog:null},
  {click:'.publication main .pub-row button:nth-child(2)'},
  {waitFor:'!!document.querySelector(".publication:not([aria-busy]) main button.cta")'},
  {eval:`(() => {
    const text = document.querySelector('.publication').innerText;
    if (!text.includes('99999') || !text.includes('textures')) throw Error('Missing client guidance after cancel: ' + text);
  })()`},
  {click:'.publication header > button'},
  {click:'[data-key="release-1"]'},
  {waitFor:'document.querySelectorAll(".publication .pub-images img").length === 4',timeout:90000},
  {waitFor:'!!document.querySelector(".pub-explore .pub-frame img")'},
  {wait:350},
  {capture:'review'},
  {eval:`(() => {
    const checks = document.querySelector('.pub-checks');
    if (checks.querySelector('input') || !checks.innerText.includes('creator'))
      throw Error('Review must explain the missing creator before asking for confirmations.');
  })()`},
  {click:'.pub-checks button'},
  {waitFor:'document.activeElement.ariaLabel==="Creator"'},
  {click:'.publication header > button'},
  {click:'#settings-button'},
  {waitFor:'!!document.querySelector(".settings-credit:not([inert])")'},
  {click:'.settings-credit [aria-label="Default creator"]'},
  {type:'Test studio'},
  {click:'.settings-credit button'},
  {waitFor:'document.querySelector(".settings-credit").innerText.includes("Default saved")'},
  {capture:'default-credit'},
  {click:'.modal-buttons button:not(.primary)'},
  {click:'[data-key="release-1"]'},
  {waitFor:'!!document.querySelector(".pub-checks input")'},
  {click:'.publication nav button:nth-child(3)'},
  {eval:`(() => {
    const recipe = () => document.querySelector('.pub-form select[aria-label="red_dye"]');
    const bases = () => document.querySelector('.pub-form [aria-label="Gather directly"]').value.split(', ');
    if (recipe().value || !bases().includes('red_dye') || !bases().includes('obsidian'))
      throw Error('Dyes and uncraftable items should default to gather directly.');
    const choose = value => {
      recipe().value = value;
      recipe().dispatchEvent(new Event('change',{bubbles:true}));
    };
    choose('red_dye_from_poppy');
    if (bases().includes('red_dye')) throw Error('Recipe conflicts with gathering.');
    choose('');
    if (!bases().includes('red_dye')) throw Error('Could not go back to gathering.');
  })()`},
  {click:'.pub-actions .cta'},
  {waitFor:'!!document.querySelector(".publication:not([aria-busy]) .pub-checks input")'},
  {eval:`(() => {
    if (!document.querySelector('.pub-page').innerText.includes('Test studio') ||
        document.querySelector('.pub-editor [aria-label="Contribution"]').value !== 'Build design')
      throw Error('Default credit was not applied to the existing draft.');
  })()`},
  {click:'.pub-type .segmented button:nth-child(3)'},
  {waitFor:'!!document.querySelector(".pub-page [data-section=usage]")'},
  {eval:`(() => {
    const usage = document.querySelector('.pub-editor [aria-label="How it works and essential tips"]');
    usage.value = 'Step through the door.';
    usage.dispatchEvent(new Event('input',{bubbles:true}));
    if (!document.querySelector('.pub-page').innerText.includes(usage.value)) throw Error('Usage preview did not update.');
  })()`},
  {capture:'usage'},
  {click:'.pub-page [data-section=usage] button:last-child'},
  {waitFor:'!document.querySelector(".pub-page [data-section=usage]") && document.querySelector(".pub-type button").ariaPressed==="true"'},
  {click:'.pub-page [data-section=explore] button'},
  {waitFor:'document.querySelector(".pub-fields [data-panel=explore]").open'},
  {eval:`(() => {
    const title = document.querySelector('.publication [aria-label="Title"]');
    const credit = document.querySelector('.publication [aria-label="Creator"]');
    const caption = document.querySelector('.publication [aria-label="Caption"]');
    caption.value = 'Stone tile';
    caption.dispatchEvent(new Event('input',{bubbles:true}));
    title.value = 'Edited tile';
    credit.value = 'Fixture creator';
    credit.dispatchEvent(new Event('input',{bubbles:true}));
    title.dispatchEvent(new Event('input',{bubbles:true}));
  })()`},
  {capture:'tour'},
  {click:'.publication nav button:nth-child(2)'},
  {waitFor:'document.querySelector(".publication > [role=status]").innerText.includes("Save or discard") && !!document.querySelector(".pub-editor")'},
  {click:'.pub-save .cta'},
  {waitFor:'document.querySelector(".publication:not([aria-busy]) .pub-preview")?.innerText.includes("Edited tile") && document.querySelector(".pub-save .cta").disabled'},
  {waitFor:'document.querySelector(".pub-fields [data-panel=explore]").open && document.querySelector(".pub-preview").scrollTop > 0'},
  {eval:`(() => {
    const checks = document.querySelector('.pub-checks');
    const boxes = [...checks.querySelectorAll('input')];
    const approve = checks.querySelector('.cta');
    if (!boxes.length || !approve.disabled) throw Error('Review must require confirmations.');
    boxes.forEach(box => box.click());
    if (approve.disabled) throw Error('All checks passed but approval remained disabled.');
    boxes[0].click();
    if (!approve.disabled) throw Error('Revoking a confirmation must disable approval.');
  })()`},
  {click:'.publication header > button'},
  {click:'[data-key="release-1"]'},
  {waitFor:'document.querySelector(".publication[open]:not([aria-busy]) .pub-switches button") && document.querySelector(".publication[open]").innerText.includes("Edited tile") && document.querySelector(".publication[open]").innerText.toLowerCase().includes("ready for review") && document.querySelector(".publication[open] .pub-page").innerText.includes("Fixture creator")'},
  {click:'.pub-switches button:first-child'},
  {waitFor:'!document.querySelector(".pub-explore")'},
  {key:'s',modifiers:['control']},
  {waitFor:'document.querySelector(".publication:not([aria-busy]) .pub-save .cta")?.disabled && !document.querySelector(".pub-explore")'},
  {click:'.publication header > button'},
  {click:'[data-key="release-1"]'},
  {waitFor:'document.querySelector(".pub-switches button")?.ariaChecked==="false"'},
  {resize:[920,680]},
  {wait:200},
  {capture:'compact'},
  {eval:`(() => {
    for (const selector of ['.pub-preview','.pub-fields','.pub-editor']) {
      const pane = document.querySelector(selector);
      if (pane.scrollWidth > pane.clientWidth) throw Error('Overflow in '+selector);
    }
  })()`},
  {click:'.pub-switches button:last-child'},
  {waitFor:'document.querySelector(".pub-page").innerText.includes("Step through the door.")'},
  {click:'.pub-save button:not(.cta)'},
  {click:'.pub-switches button:first-child'},
  {waitFor:'document.querySelector(".pub-explore")?.innerText.includes("Stone tile") && !!document.querySelector(".pub-explore img")'},
  {click:'.pub-save .cta'},
  {waitFor:'document.querySelector(".publication:not([aria-busy]) .pub-save .cta")?.disabled'},
  {click:'.publication nav button:nth-child(2)'},
  {waitFor:'!!document.querySelector(".release-gallery")'},
];
const script = join(root,'steps.json');
await writeFile(script,JSON.stringify(steps));
execFileSync(process.execPath,[join(import.meta.dirname,'ui-shot.ts'),'--no-build','--workspace',root,
  '--steps',script,'--out',join(root,'release.png'),...process.argv.slice(2)],{stdio:'inherit'});
const saved = JSON.parse(await readFile(join(dir,'release','writing.json'),'utf8'));
if (saved.page.usage || saved.page.archetypes.join() !== 'architectural' || saved.hidden.usage.text !== 'Step through the door.')
  throw Error('Hidden instructions or page type were lost.');
if (saved.page.title !== 'Edited tile' || saved.page.credits[0]?.creator !== 'Fixture creator')
  throw Error('Editor correction was not saved.');
if (saved.page.explore?.[0]?.asset !== 'floor-cutaway' || saved.page.explore[0].text !== 'Stone tile')
  throw Error('Explore did not preserve the edited floor plan.');
const files = await readdir(join(dir,'exports','v001'));
if (files.length !== 4) throw Error('Expected exactly one four-photo shoot.');
const sections = await readdir(join(dir,'release'));
if (!sections.includes('materials.json') || sections.includes('approvals.json') || sections.includes('bundles'))
  throw Error('Expected a private, unapproved draft with material choices.');
console.log('Publication desktop check passed.');
