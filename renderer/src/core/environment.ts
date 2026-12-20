/** Options shared by Studio, saved photos and publication shoots. Percentages
 * are relative to the biome recipe, except water which uses Build height. */
export const grounds = { auto: 'Detect terrain', level: 'Level clearing', blend: 'Continue terrain' };
export const surfaces = {
  native: 'Biome surface', grass_block: 'Grass', moss_block: 'Moss', gravel: 'Gravel', sand: 'Sand',
  red_sand: 'Red sand', snow_block: 'Snow', packed_ice: 'Packed ice', stone: 'Stone',
};
export const environmentLimits = { relief: [0, 100], vegetation: [0, 100], waterline: [-1, 150] } as const;
export interface Environment {
  ground: keyof typeof grounds;
  surface: keyof typeof surfaces;
  relief: number;
  vegetation: number;
  waterline: number;
}
export const defaults: Environment = { ground: 'auto', surface: 'native', relief: 100, vegetation: 100, waterline: -1 };
export const environmentKeys = Object.keys(defaults) as (keyof Environment)[];

export function checkedEnvironment(input: Partial<Environment>): Environment {
  const result = { ...defaults };
  for (const key of ['ground', 'surface'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !Object.hasOwn(key === 'ground' ? grounds : surfaces, value))
      throw new Error('Invalid setting for ' + key);
  }
  if (input.ground !== undefined) result.ground = input.ground;
  if (input.surface !== undefined) result.surface = input.surface;
  for (const key of Object.keys(environmentLimits) as (keyof typeof environmentLimits)[]) {
    const value = input[key];
    if (value === undefined) continue;
    const [lo, hi] = environmentLimits[key];
    if (!Number.isInteger(value) || value < lo || value > hi) throw new Error('Invalid setting for ' + key);
    result[key] = value;
  }
  return result;
}

export function immersion({ landscape, waterline }: Pick<Environment,'waterline'> & { landscape: string }) {
  return waterline < 0 ? (landscape === 'ocean' ? 80 : 0) : waterline;
}
