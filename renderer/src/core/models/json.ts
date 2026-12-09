import type { AssetSource } from '../types.ts';

export type JsonObject = { readonly [key: string]: unknown };

const decoder = new TextDecoder();

export type JsonRead =
  | { readonly ok: true; readonly value: JsonObject }
  | { readonly ok: false; readonly missing: boolean; readonly error: string };

/** Reads and parses a JSON object from `source`, never throwing. */
export function readJsonObject(source: AssetSource, path: string): JsonRead {
  const bytes = source.read(path);
  if (bytes === undefined) return { ok: false, missing: true, error: `${path} not found in ${source.label}` };
  try {
    const value: unknown = JSON.parse(decoder.decode(bytes));
    if (!isObject(value)) return { ok: false, missing: false, error: `${path} is not a JSON object` };
    return { ok: true, value };
  } catch (e) {
    return { ok: false, missing: false, error: `${path} is not valid JSON: ${(e as Error).message}` };
  }
}

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
