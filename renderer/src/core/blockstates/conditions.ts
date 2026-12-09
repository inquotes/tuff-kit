import { isObject } from '../models/json.ts';

export type Properties = Readonly<Record<string, string>>;
export type Condition = (properties: Properties) => boolean;

export type ConditionParse = { readonly ok: true; readonly test: Condition } | { readonly ok: false; readonly error: string };

/**
 * Parses a multipart `when` (26.3 `Condition`): either `{ "OR": [...] }` / `{ "AND": [...] }` with
 * nested conditions (the combiner must be the only key), or a map of property → terms where all
 * properties must match. Terms are `|`-separated and any one matching is enough; a term `!v`
 * matches any value but `v`. A property the state lacks matches only negated terms.
 */
export function parseCondition(raw: unknown): ConditionParse {
  if (!isObject(raw)) return { ok: false, error: '"when" is not an object' };
  const keys = Object.keys(raw);
  const combiner = keys.find((k) => k === 'OR' || k === 'AND');
  if (combiner !== undefined) {
    if (keys.length !== 1) return { ok: false, error: `"${combiner}" must be the only key of its condition` };
    const list = raw[combiner];
    if (!Array.isArray(list)) return { ok: false, error: `"${combiner}" is not a list` };
    const tests: Condition[] = [];
    for (const item of list) {
      const parsed = parseCondition(item);
      if (!parsed.ok) return parsed;
      tests.push(parsed.test);
    }
    return {
      ok: true,
      test: combiner === 'OR' ? (p) => tests.some((t) => t(p)) : (p) => tests.every((t) => t(p)),
    };
  }

  const checks: [property: string, terms: { value: string; negated: boolean }[]][] = [];
  for (const [property, value] of Object.entries(raw)) {
    if (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number') {
      return { ok: false, error: `condition on "${property}" is not a string` };
    }
    const terms = String(value)
      .split('|')
      .map((t) => (t.startsWith('!') ? { value: t.slice(1), negated: true } : { value: t, negated: false }));
    if (terms.some((t) => t.value === '')) return { ok: false, error: `condition on "${property}" has an empty term` };
    checks.push([property, terms]);
  }
  return {
    ok: true,
    test: (p) => checks.every(([property, terms]) => terms.some((t) => (p[property] === t.value) !== t.negated)),
  };
}
