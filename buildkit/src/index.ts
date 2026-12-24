/**
 * buildkit: what a Run's build script (`build.ts`) imports to make a Schematic.
 * Shares the renderer's `core/` (see docs/adr/0002). Terms follow /GLOSSARY.md.
 * The API reference for build scripts is ../README.md.
 */
export { openBuild, workspaceOf, type OpenOptions } from './open.ts';
export { nbt, TAG_COMPOUND, TAG_FLOAT } from '../../renderer/src/core/nbt/index.ts';
export {
  Build,
  type BuildReport,
  type BuildSetup,
  type DoorOptions,
  type FrameOptions,
  type GableRoofOptions,
  type GradientOptions,
  type MixOptions,
  type SchematicOptions,
  type WindowOptions,
  type Wall,
} from './build.ts';
export { BuildError, formatBlock, parseBlockSpec } from './blocks.ts';
export { Mix, type Axis, type Material, type Pos } from './materials.ts';
export type { Direction } from './grid.ts';
export type { CheckName, CheckResult } from './checks.ts';
export { formatSummary, type SaveResult } from './save.ts';
export { DEFAULT_RENDER_SIZE, DEFAULT_VIEWS, render, RenderError, renderFileName, type RenderOptions, type RenderResult } from './render.ts';
