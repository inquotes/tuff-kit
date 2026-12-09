export { buildCatalog, type BuildOptions } from './build.ts';
export { serializeCatalog, parseCatalog } from './json.ts';
export { familyOf, familyTrace, type NamingContext } from './families.ts';
export { FAMILY_OVERRIDES } from './familyOverrides.ts';
export { BUSY_SCALE } from './appearance.ts';
export {
  CATALOG_FORMAT,
  SHAPES,
  type Catalog,
  type CatalogBlock,
  type CatalogFamily,
  type Look,
  type Shape,
} from './types.ts';
export { explainFamily, familyOfBlock, shapedVariant, familiesByHue, familiesByValue } from './lookup.ts';
