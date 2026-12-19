import Ajv from 'ajv';
import schema from './release.schema.json' with { type: 'json' };
import type { ReleaseSource } from './source.ts';

export interface Feature {
  name: string;
  title: string;
  text: string;
  asset: string;
  markers?: {x:number; y:number; title:string; text:string}[];
}

export interface Page {
  title: string;
  category: string;
  summary: string;
  archetypes: ('architectural' | 'technical')[];
  explore?: Feature[];
  usage?: {
    text: string;
    note?: string;
    illustration?: {asset:string; label:string};
    tasks?: {title:string; steps:string[]}[];
    verification?: {summary:string; evidence:string; inGame:'pending'|'partial'|'tested'};
  };
  credits: {creator:string; contribution:string; url?:string}[];
  incorporates?: {id:string; title:string; description:string}[];
  assumptions?: string;
}

export interface Writing {
  page: Page;
  evidence: {
    sha256: string;
    claims: {claim:string; source:string; file?:string; kind:'file'|'gameplay'|'editor'}[];
    gaps: string;
    questions: string[];
  };
}

// Drafts can have blank answers and provisional references. Reject structural
// errors before saving, so an unfinished section always reopens in the editor.
const {title,category,summary,archetypes,explore,usage,credits,incorporates,assumptions} = schema.properties;
const string = {type:'string'};
const writingShape = new Ajv({allErrors:true}).compile<Writing>({
  type:'object', definitions:schema.definitions, required:['page','evidence'], additionalProperties:false,
  properties:{
    page:{type:'object',required:['title','category','summary','archetypes','credits'],additionalProperties:false,
      properties:{title,category,summary,archetypes,explore,usage,credits,incorporates,assumptions}},
    evidence:{type:'object',required:['sha256','claims','gaps','questions'],properties:{
      sha256:string,gaps:string,questions:{type:'array',items:string},
      claims:{type:'array',items:{type:'object',required:['claim','source','kind'],properties:{
        claim:string,source:string,kind:string,file:{type:'string',minLength:1},
      }}},
    }},
  },
});

export function checkWriting(value: unknown): asserts value is Writing {
  if (writingShape(value)) return;
  const structural = writingShape.errors!.filter(e => ['type','required','additionalProperties'].includes(e.keyword));
  if (structural.length) throw Error(structural.map(e => 'writing.json' + e.instancePath + ' ' + e.message).join('\n'));
}

export function initialWriting(source: ReleaseSource): Writing {
  return {
    page:{title:'',category:'',summary:'',archetypes:[],credits:[]},
    evidence:{sha256:source.sha256,claims:[],gaps:'',questions:[]},
  };
}

export function publicationPrompt(source: ReleaseSource): string {
  return 'Prepare publication copy for ' + source.version + ' in "' + source.dir +
    '". Follow docs/publication.md in tuff-kit. Read release/draft.json and the matching evidence. ' +
    'Revise only release/writing.json, retaining editor corrections. Report unresolved questions. ' +
    'Do not run a Build, approve, export or deploy.';
}

export function guidance(writing: Writing, digest: string) {
  const {page, evidence} = writing;
  const errors: string[] = [];
  const suggestions: string[] = [];
  if (evidence.sha256 !== digest) errors.push('Recheck copy, claims and sources against this Version.');
  if (!evidence.claims.length || evidence.claims.some(c => !c.claim.trim() || !c.source.trim() ||
      !['file','gameplay','editor'].includes(c.kind))) errors.push('Record a claim and its source for each check.');
  for (const question of evidence.questions) errors.push('Resolve before approval — ' + question);
  const verification = page.usage?.verification;
  if (page.archetypes.includes('technical') && !verification)
    errors.push('Technical Builds require Usage and verification.');
  const gameplay = evidence.claims.some(c => c.kind === 'gameplay' && c.source.trim());
  if (verification && verification.inGame !== 'pending' && !gameplay)
    errors.push('Supply gameplay evidence for partial or tested status.');
  if (verification && verification.inGame !== 'tested' && !evidence.gaps.trim())
    errors.push('Record what remains untested and keep essential limitations visible.');
  const rates = /\d[\d,.]*\s*(?:items?|blocks?|stacks?)?\s*(?:\/|per\s+)(?:h(?:our)?|m(?:inute)?|s(?:econd)?|tick)s?\b/gi;
  const normalize = (rate: string) => rate.toLowerCase().replace(/[\s,]/g,'').replace('per','/');
  const measured = new Set(evidence.claims.filter(c => c.kind === 'gameplay')
    .flatMap(c => c.claim.match(rates) ?? []).map(normalize));
  for (const rate of new Set(JSON.stringify(page).match(rates))) {
    if (!measured.has(normalize(rate)))
      errors.push('Remove the unsupported rate or cite it in a gameplay claim: ' + rate);
  }
  for (const c of evidence.claims) {
    if (!c.file && /\S+\.(?:md|txt|log|json|png|litematic)\b/i.test(c.source))
      errors.push('Set the Build-relative evidence file for ' + c.claim);
  }
  if (!page.explore?.length) suggestions.push('Consider a tour if a view would make the layout clearer.');
  return {page, errors, suggestions};
}
