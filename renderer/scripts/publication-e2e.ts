/** Drive the real desktop workflow on a generated one-block Version, stopping before approval. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { litematic } from '../src/core/schematic/test-litematic.ts';

const root = await mkdtemp(join(tmpdir(),'publication-ui-'));
const dir = join(root,'builds','tile');
await mkdir(dir,{recursive:true});
const jar = join(root,'client.jar');
await writeFile(jar, zipSync({'version.json':strToU8('{"id":"26.3","world_version":5023}')}));
await writeFile(join(dir,'tile_v001.litematic'),litematic([{
  name:'tile',position:[0,0,0],size:[1,1,1],cells:[1],
  table:[{name:'minecraft:air'},{name:'minecraft:stone'}],
}],{name:'Tile v001'}));
const steps = [
  {click:'[data-area="builds"]'},
  {waitFor:'!!document.querySelector(\'[data-build="tile"]\')'},
  {click:'[data-build="tile"]'},
  {click:'[data-key="release-1"]'},
  {waitFor:'!!document.querySelector(".publication input")'},
  {eval:'document.querySelector(".publication [placeholder]").value="26.3"'},
  {click:'.publication input[type=checkbox]'},
  {dialog:jar},
  {click:'.publication .cta'},
  {waitFor:'!!document.querySelector(".publication .pub-checks button:disabled")'},
  {click:'.publication nav button:nth-child(3)'},
  {eval:`(() => {
    const box = document.querySelector('.publication textarea');
    const writing = JSON.parse(box.value);
    writing.page.title = 'Edited tile';
    box.value = JSON.stringify(writing);
    box.dispatchEvent(new Event('input'));
  })()`},
  {click:'.publication .cta'},
  {waitFor:'document.querySelector(".publication").innerText.includes("Edited tile")'},
  {click:'.publication nav button:nth-child(2)'},
  {waitFor:'!!document.querySelector(".release-gallery")'},
];
const script = join(root,'steps.json');
await writeFile(script,JSON.stringify(steps));
execFileSync(process.execPath,[join(import.meta.dirname,'ui-shot.ts'),'--no-build','--workspace',root,
  '--steps',script,'--out',join(root,'release.png'),...process.argv.slice(2)],{stdio:'inherit'});
const saved = JSON.parse(await readFile(join(dir,'release','writing.json'),'utf8'));
if (saved.page.title !== 'Edited tile') throw Error('Editor correction was not saved.');
console.log('Publication desktop check passed.');
