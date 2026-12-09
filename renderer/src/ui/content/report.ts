/**
 * What opening a Schematic found, kept structured so a panel can list it; `summaryLines` turns it
 * into the short lines the status bar shows.
 */

import { MISSING_TEXTURE } from '../../core/models/index.ts';
import type { Vec3 } from '../../core/types.ts';
import type { EntityReport } from '../../core/entities/index.ts';

export interface CountedName {
  readonly name: string;
  readonly count: number;
}

export interface LoadReport {
  readonly name: string;
  readonly size: Vec3;
  /** Non-air blocks (air, cave_air and void_air don't count). */
  readonly blockCount: number;
  readonly regionNames: readonly string[];
  /** The Schematic reader's own warnings (format oddities, overlapping Regions…). */
  readonly readerWarnings: readonly string[];
  /** Set when the Schematic was saved by a different game version than the Target version. */
  readonly versionMismatch?: {
    readonly schematicDataVersion: number;
    readonly targetVersion: string;
    readonly targetDataVersion: number;
  };
  /** Block IDs the Target version doesn't define, drawn as magenta cubes. */
  readonly unknownBlocks: readonly CountedName[];
  /** Families tuff-kit doesn't draw yet (chests, banners, fluids…), by family. */
  readonly notDrawnYet: readonly CountedName[];
  /** Known blocks that nothing draws (should stay empty). */
  readonly noGeometry: readonly CountedName[];
  /** Texture IDs the game files don't have; drawn as the magenta-and-black checker. */
  readonly missingTextures: readonly string[];
  /** Blockstate and model files that couldn't be used as they are, by block. */
  readonly resolverProblems: readonly { readonly block: string; readonly problems: readonly string[] }[];
  /** Milliseconds per stage of the load. */
  readonly timings: Readonly<Record<string, number>>;
  /** Quads drawn per layer. */
  readonly quads: { readonly solid: number; readonly cutout: number; readonly translucent: number };
  /** Entities: counts per type, which were drawn as labelled placeholders, what couldn't be drawn. */
  readonly entities?: EntityReport;
}

/**
 * The textures to report as missing: those the atlas lacked that this Schematic uses (the atlas
 * may be shared with an earlier load), without the stand-in texture Unknown blocks are drawn with,
 * which is never a file.
 */
export function missingTextures(atlasMissing: readonly string[], used: readonly ReadonlySet<string>[]): string[] {
  return atlasMissing.filter((id) => id !== MISSING_TEXTURE && used.some((set) => set.has(id)));
}

const list = (items: readonly CountedName[], max = 6): string => {
  const shown = items.slice(0, max).map((i) => `${i.name.replace(/^minecraft:/, '')} ×${i.count.toLocaleString('en')}`);
  if (items.length > max) shown.push(`${items.length - max} more`);
  return shown.join(', ');
};

const total = (items: readonly CountedName[]): number => items.reduce((n, i) => n + i.count, 0);

/** One line per kind of problem, for the status bar's warning list. */
export function summaryLines(report: LoadReport): string[] {
  const lines = [...report.readerWarnings];
  const v = report.versionMismatch;
  if (v !== undefined) {
    const relation = v.schematicDataVersion > v.targetDataVersion ? 'a newer' : 'an older';
    lines.push(
      `Saved by ${relation} Minecraft (data version ${v.schematicDataVersion}) than the Target version ${v.targetVersion} (${v.targetDataVersion}); some blocks may not match.`,
    );
  }
  if (report.unknownBlocks.length > 0) {
    lines.push(`Unknown blocks (magenta), ${total(report.unknownBlocks).toLocaleString('en')}: ${list(report.unknownBlocks)}`);
  }
  if (report.notDrawnYet.length > 0) {
    lines.push(`Not drawn yet, ${total(report.notDrawnYet).toLocaleString('en')}: ${list(report.notDrawnYet, 10)}`);
  }
  if (report.noGeometry.length > 0) lines.push(`No geometry: ${list(report.noGeometry)}`);
  if (report.missingTextures.length > 0) {
    const shown = report.missingTextures.slice(0, 6).join(', ');
    lines.push(`Missing textures (checker), ${report.missingTextures.length}: ${shown}${report.missingTextures.length > 6 ? ', …' : ''}`);
  }
  if (report.resolverProblems.length > 0) {
    const first = report.resolverProblems[0]!;
    lines.push(
      `Model problems in ${report.resolverProblems.length} block${report.resolverProblems.length === 1 ? '' : 's'}, e.g. ${first.block.replace(/^minecraft:/, '')}: ${first.problems[0]}`,
    );
  }
  const entities = report.entities;
  if (entities !== undefined && entities.placeholders.length > 0) {
    lines.push(`Entities drawn as placeholders, ${total(entities.placeholders).toLocaleString('en')}: ${list(entities.placeholders, 10)}`);
  }
  if (entities !== undefined && entities.problems.length > 0) lines.push(`Entities that could not be drawn: ${entities.problems.slice(0, 3).join('; ')}`);
  if (entities !== undefined && entities.partial.length > 0) {
    const parts = entities.partial.slice(0, 4).map((p) => `${p.name.replace(/^minecraft:/, '')} (${p.missing.join(', ')})`);
    lines.push(`Entities drawn without some parts: ${parts.join('; ')}${entities.partial.length > 4 ? '; …' : ''}`);
  }
  return lines;
}
