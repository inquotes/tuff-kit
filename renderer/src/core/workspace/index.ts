/**
 * The Workspace's file formats, pure (no file system): Palettes, Briefs, Version
 * names and the Copy prompt line. Reading and writing them on disk is in
 * src/node/workspace.
 */
export {
  LAYOUT, nameProblem, isValidName, slugify, versionId, versionFileName, versionFileNames, parseVersionFileName,
  versionDisplayName, nextVersionNumber, type VersionFileKind,
} from './names.ts';
export { parsePalette, serializePalette, checkPalette, type Palette } from './palette.ts';
export { BUILT_IN_PALETTES, builtInPalette } from './builtInPalettes.ts';
export {
  parseBrief, serializeBrief, checkBrief, referenceProblem, validationFor, type Brief, type BuildType, type ValidationPreferences,
} from './brief.ts';
export { parseSize, formatSize, type BriefSize, type SizeLimit } from './size.ts';
export { buildPrompt, promptLine, defaultPromptKind, type PromptKind } from './prompt.ts';
export { WorkspaceFileError } from './yaml.ts';
