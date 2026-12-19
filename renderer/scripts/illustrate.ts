/** Regenerate one or all saved Illustrated Features using the normal headless renderer. */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { hash } from '../src/node/publication/files.ts';
import { renderIllustrations } from '../src/node/publication/illustrations.ts';
import { openSource } from '../src/node/publication/source.ts';

const args = process.argv.slice(2);
const [build, only] = args.filter(arg => arg !== '--no-build');
if (!build) throw Error('Usage: node scripts/illustrate.ts <Build folder> [illustration-id] [--no-build]');
const source = await openSource(resolve(build));
const temp = await mkdtemp(join(source.dir, 'release', '.illustrate-'));
try {
  // Give each hidden window the same pinned bytes even if a file is replaced mid-batch.
  const schematic = join(temp, 'source.litematic');
  const jar = join(temp, 'client.jar');
  for (const [path, digest, output] of [
    [source.file, source.sha256, schematic],
    [source.jar, source.draft.clientHash, jar],
  ] as const) {
    const bytes = await readFile(path);
    if (hash(bytes) !== digest) throw Error(path + ' changed while opening the Release.');
    await writeFile(output, bytes, { flag: 'wx' });
  }
  let built = args.includes('--no-build');
  const output = join(temp, 'frame.png');
  await renderIllustrations(source, async ({ selection, view, size, subject }) => {
    console.log('Rendering ' + subject);
    execFileSync(process.execPath, [
      join(import.meta.dirname, 'shot.ts'), schematic, '--client-jar', jar, '--out', output,
      '--cutaway', JSON.stringify({ selection, view }), '--size', size.join('x'), ...(built ? ['--no-build'] : []),
    ], { stdio: 'inherit', windowsHide: true });
    built = true;
    const png = await readFile(output);
    await rm(output);
    return png;
  }, only);
  console.log('Check markers and captions against the final PNGs in ' + join(source.dir, 'release', 'illustrations'));
} finally {
  await rm(temp, { recursive: true, force: true });
}
