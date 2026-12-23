import { app, safeStorage } from 'electron';
import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { readJson, writeJson } from '../node/publication/files.ts';
import type { AISettings, AISettingsAction } from '../preload/api.ts';
import type { DefaultCredit } from '../node/publication/guidance.ts';

export async function releaseCredit(value?:DefaultCredit|null):Promise<DefaultCredit|undefined> {
  const file = join(app.getPath('userData'),'release-credit.json');
  if (value === null) {
    await rm(file,{force:true});
    return;
  }
  const credit = value ?? await readJson<DefaultCredit>(file);
  if (credit === undefined) return;
  if (typeof credit?.creator !== 'string' || !credit.creator.trim() ||
      typeof credit.contribution !== 'string' || !credit.contribution.trim())
    throw Error('Enter both a creator and a contribution.');
  const result = {creator:credit.creator.trim(),contribution:credit.contribution.trim()};
  if (value !== undefined) await writeJson(file,result);
  return result;
}

type Saved = {encrypted:string;automatic:boolean};
const path = () => join(app.getPath('userData'),'release-ai.json');

async function available() {
  return await safeStorage.isAsyncEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');
}

export async function releaseSettings(action:AISettingsAction):Promise<AISettings> {
  const file = path();
  if (action.kind === 'remove') await rm(file,{force:true});
  let saved = await readJson<Saved>(file);
  if (action.kind === 'save') {
    if (!await available()) throw Error('Set up an OS credential store to save your API key.');
    const key = action.key.trim();
    if (!/^sk-[a-zA-Z0-9_-]{20,}$/.test(key)) throw Error('Enter a valid OpenAI API key.');
    saved = {encrypted:(await safeStorage.encryptStringAsync(key)).toString('base64'),automatic:true};
    await writeJson(file,saved);
  }
  if (action.kind === 'automatic' && saved) {
    saved.automatic = action.enabled === true;
    await writeJson(file,saved);
  }
  return {configured:!!saved,automatic:saved?.automatic === true};
}

export async function releaseKey(automatic:boolean) {
  const saved = await readJson<Saved>(path());
  if (!saved || (automatic && !saved.automatic)) return;
  if (!await available()) throw Error('Credential store unavailable.');
  return (await safeStorage.decryptStringAsync(Buffer.from(saved.encrypted,'base64'))).result;
}
