import { basename, join } from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { checkedEnvironment, environmentKeys } from '../core/environment.ts';
import { landscapeLayout } from '../core/landscapes.ts';
import { defaultPhoto, presetPhoto, landscapes, lighting } from '../core/photo.ts';
import { shots, type Scene } from '../node/publication/prepare.ts';
import type { ReleaseSource } from '../node/publication/source.ts';
import { spawnHeadless } from '../node/shotProfile.ts';
import type { Plan } from '../node/publication/illustrations.ts';

async function headless(args:string[]) {
  const child = spawnHeadless(process.execPath,[
    ...(process.defaultApp ? [process.argv[1]!] : []),...args,
  ],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output = '', issues = '';
  child.stdout!.setEncoding('utf8').on('data',chunk => { output += chunk; });
  child.stderr!.setEncoding('utf8').on('data',chunk => { issues = (issues + chunk).slice(-1600); });
  const code = await new Promise<number|null>((resolve,reject) => {
    child.once('error',reject);
    child.once('close',resolve);
  });
  if (code !== 0) {
    console.warn('Release render failed',code,issues);
    throw Error('The renderer stopped before finishing. Try again or use the agent prompt.');
  }
  return output;
}

export async function releasePlan(source:ReleaseSource, {selection,view,size}:Plan) {
  const dir = await mkdtemp(join(tmpdir(),'kit-floor-'));
  const out = join(dir,'floor.png');
  try {
    await headless([source.file,'--client-jar',source.jar,'--shot',out,
      '--cutaway',JSON.stringify({selection,view}),'--size',size.join('x')]);
    return await readFile(out);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}

/** Use the same isolated renderer as Studio. Only accept this child's exact
 * outputs, including any collision suffix assigned by ShotSession. */
export async function releaseShoot(source:ReleaseSource, scene:Scene): Promise<string[]> {
  if (!Object.hasOwn(landscapes,scene.landscape) || (scene.light !== 'auto' && !Object.hasOwn(lighting,scene.light)))
    throw Error('Choose a Studio landscape and light.');
  const environment = checkedEnvironment(scene);
  const size = source.volume.size;
  for (const shot of shots) {
    const settings = presetPhoto(shot, size, { ...defaultPhoto(size), ...environment, landscape: scene.landscape });
    landscapeLayout(size, settings);
  }
  const output = await headless([
    '--studio',source.dir,'--version',source.version,'--client-jar',source.jar,
    ...environmentKeys.map(key => '--' + key + '=' + environment[key]),
    '--locations',scene.landscape,'--lights',scene.light,'--shots',shots.join(','),
  ]);
  const files = output.split(/\r?\n/).filter(line => line.startsWith('Render written: '))
    .map(line => basename(line.slice('Render written: '.length)));
  if (files.length !== shots.length) {
    throw Error('Studio could not finish all four views. Retry in Gallery or choose existing exports.');
  }
  return files;
}
