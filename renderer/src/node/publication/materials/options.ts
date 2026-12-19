import Ajv from 'ajv';
import type { DisplayOptions } from './display.ts';
import type { RecipeOptions } from './recipes.ts';
import type { SurvivalOptions } from './survival.ts';

export interface MaterialOptions extends SurvivalOptions, RecipeOptions, DisplayOptions {
  /** Confirm placement and setup decisions against exactly this Schematic. */
  sha256?: string;
}

const id = { type: 'string', pattern: '^[a-z][a-z0-9_]*$' };
const text = { type: 'string', pattern: '\\S' };
const units = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const mapping = (entry: object, key = id) => ({ type: 'object', propertyNames: key, additionalProperties: entry });
const record = (properties: object, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });

const valid = new Ajv({ allErrors: true }).compile<MaterialOptions>(record({
  sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  placements: mapping(record({ items: mapping(units), reason: text }, ['items', 'reason']), text),
  setup: { type: 'array', items: record({
    id, kind: { enum: ['correct', 'add'] }, quantity: { ...units, minimum: 0 }, reason: text,
  }, ['id', 'kind', 'quantity', 'reason']) },
  bases: { type: 'array', items: id, uniqueItems: true },
  choices: mapping(text),
  substitutions: mapping(id, text),
  transformations: mapping(record({ input: id, reason: text }, ['input', 'reason'])),
  display: mapping(record({
    name: text, stack: units, icon: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]*\\.png$' }, reason: text,
  }, ['reason'])),
}, []));

export function validateMaterialOptions(value: unknown): asserts value is MaterialOptions {
  if (valid(value)) return;
  throw Error(valid.errors!.map(e =>
    'Materials' + e.instancePath + ' ' + e.message + ' ' + (e.params.additionalProperty ?? '')).join('\n'));
}
