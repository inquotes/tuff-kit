export {
  bakeModel,
  CARDINAL_SHADE,
  CUTOUT,
  faceUvs,
  LAYER_NAMES,
  QUAD_FLOATS,
  SHADE_BYTES,
  SOLID,
  TRANSLUCENT,
  type BakedModel,
  type Layer,
  type TextureLookup,
} from './bake.ts';
export { LayerWriter, type LayerBuffers, type MeshBuffers } from './buffers.ts';
export { addCoverage, COVERAGE_WORDS, SIDE_WORDS } from './coverage.ts';
export { DIRECTION_NAMES, dirOf, type Dir } from './directions.ts';
export { VolumeMesher, type BakeCache, type FreeQuads, type MeshOptions, type TintResolver, type VolumeMesherOptions } from './mesher.ts';
export { canOcclude, selfCullOf, type SelfCull } from './occlusion.ts';
export { planStates, type CountedName, type StatePlan } from './plan.ts';
export { elementMatrix, placementMatrix, rotateDirection, uvLockMatrix } from './rotation.ts';
export {
  defaultSources,
  invisibleSource,
  isAir,
  isInvisible,
  jsonModelSource,
  prepareSources,
  resolveParts,
  unknownBlockSource,
  type CellContext,
  type CellQuad,
  type GeometrySource,
  type QuadSink,
  type PreparedTextures,
  type RuntimeTextures,
  type SourceContext,
  type SourceResult,
  type StatePart,
} from './sources.ts';
export { atlasTextures } from './textures.ts';
