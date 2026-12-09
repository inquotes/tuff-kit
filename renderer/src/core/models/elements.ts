import type { Direction, ModelElement, ModelFace, Vec3 } from '../types.ts';
import { defaultFaceUv } from './defaultUv.ts';
import { isNumber, isObject } from './json.ts';
import { MISSING_TEXTURE } from './missing.ts';
import type { TextureResolution } from './textures.ts';

const DIRECTIONS: readonly Direction[] = ['down', 'up', 'north', 'south', 'west', 'east'];

function isDirection(value: unknown): value is Direction {
  return typeof value === 'string' && (DIRECTIONS as readonly string[]).includes(value);
}

function numbers(value: unknown, length: number): number[] | undefined {
  return Array.isArray(value) && value.length === length && value.every(isNumber) ? value : undefined;
}

function vec3(value: unknown): Vec3 | undefined {
  const n = numbers(value, 3);
  return n && [n[0]!, n[1]!, n[2]!];
}

/** Builds the elements of a model with its texture variables already resolved. Never throws. */
export function parseElements(raw: unknown, textures: TextureResolution, problems: string[]): ModelElement[] {
  if (!Array.isArray(raw)) {
    problems.push('"elements" is not a list');
    return [];
  }
  const elements: ModelElement[] = [];
  raw.forEach((value, index) => {
    const element = parseElement(value, textures, problems, `element ${index}`);
    if (element !== undefined) elements.push(element);
  });
  return elements;
}

function parseElement(
  raw: unknown,
  textures: TextureResolution,
  problems: string[],
  where: string,
): ModelElement | undefined {
  if (!isObject(raw)) {
    problems.push(`${where} is not an object`);
    return undefined;
  }
  const from = vec3(raw['from']);
  const to = vec3(raw['to']);
  if (from === undefined || to === undefined) {
    problems.push(`${where} has no valid "from"/"to"`);
    return undefined;
  }

  let shadeDirectionOverride: Direction | undefined;
  const override = raw['shade_direction_override'];
  if (override !== undefined) {
    if (isDirection(override)) shadeDirectionOverride = override;
    else problems.push(`${where} has an unknown shade_direction_override ${JSON.stringify(override)}`);
  }

  let lightEmission = 0;
  const light = raw['light_emission'];
  if (light !== undefined) {
    if (isNumber(light) && Number.isInteger(light) && light >= 0 && light <= 15) lightEmission = light;
    else problems.push(`${where} has a light_emission outside 0–15`);
  }

  const faces: Partial<Record<Direction, ModelFace>> = {};
  const rawFaces = raw['faces'];
  if (isObject(rawFaces)) {
    for (const [direction, face] of Object.entries(rawFaces)) {
      if (!isDirection(direction)) {
        problems.push(`${where} has a face named "${direction}"`);
        continue;
      }
      const parsed = parseFace(face, from, to, direction, textures, problems, `${where} ${direction} face`);
      if (parsed !== undefined) faces[direction] = parsed;
    }
  } else {
    problems.push(`${where} has no "faces"`);
  }

  return {
    from,
    to,
    rotation: parseRotation(raw['rotation'], problems, where),
    shade: true,
    ...(shadeDirectionOverride !== undefined && { shadeDirectionOverride }),
    lightEmission,
    faces,
  };
}

function parseRotation(raw: unknown, problems: string[], where: string): ModelElement['rotation'] {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) {
    problems.push(`${where} has an unreadable rotation`);
    return undefined;
  }
  let origin = vec3(raw['origin']);
  if (origin === undefined) {
    problems.push(`${where} rotation has no valid origin; using the centre`);
    origin = [8, 8, 8];
  }
  const rescale = raw['rescale'] === true;
  const axis = raw['axis'];
  const angle = raw['angle'];
  if (axis !== undefined || angle !== undefined) {
    if ((axis === 'x' || axis === 'y' || axis === 'z') && isNumber(angle)) return { origin, axis, angle, rescale };
    problems.push(`${where} rotation has an invalid axis/angle`);
    return undefined;
  }
  const { x = 0, y = 0, z = 0 } = raw;
  if ('x' in raw || 'y' in raw || 'z' in raw) {
    if (isNumber(x) && isNumber(y) && isNumber(z)) return { origin, x, y, z, rescale };
  }
  problems.push(`${where} rotation needs either axis and angle or x, y and z`);
  return undefined;
}

function parseFace(
  raw: unknown,
  from: Vec3,
  to: Vec3,
  direction: Direction,
  textures: TextureResolution,
  problems: string[],
  where: string,
): ModelFace | undefined {
  if (!isObject(raw)) {
    problems.push(`${where} is not an object`);
    return undefined;
  }

  // The game looks `texture` up as a variable name with or without the leading '#'.
  let texture = MISSING_TEXTURE;
  let forceTranslucent = false;
  const ref = raw['texture'];
  if (typeof ref === 'string') {
    const name = ref.startsWith('#') ? ref.slice(1) : ref;
    const resolved = textures.resolved.get(name);
    if (resolved !== undefined) {
      texture = resolved.id;
      forceTranslucent = resolved.forceTranslucent;
    } else {
      problems.push(`${where}: texture ${textures.unresolved.get(name) ?? `#${name} is not defined`}`);
    }
  } else {
    problems.push(`${where} has no texture`);
  }

  let uv = defaultFaceUv(from, to, direction);
  const rawUv = raw['uv'];
  if (rawUv !== undefined) {
    const n = numbers(rawUv, 4);
    if (n !== undefined) uv = [n[0]!, n[1]!, n[2]!, n[3]!];
    else {
      problems.push(`${where} has an invalid uv`);
    }
  }

  let rotation = 0;
  const rawRotation = raw['rotation'];
  if (rawRotation !== undefined) {
    const r = isNumber(rawRotation) ? ((rawRotation % 360) + 360) % 360 : NaN;
    if (r === 0 || r === 90 || r === 180 || r === 270) rotation = r;
    else problems.push(`${where} has a rotation that isn't a multiple of 90`);
  }

  const cull = raw['cullface'];
  const tint = raw['tintindex'];
  return {
    texture,
    uv,
    rotation,
    cullface: isDirection(cull) ? cull : undefined,
    tintIndex: isNumber(tint) ? Math.trunc(tint) : -1,
    ...(forceTranslucent && { forceTranslucent }),
  };
}
