/**
 * THE SEAM where the Schematic pipeline plugs in: Schematic bytes + game files in, something the
 * Viewer can show out. Everything before this (opening files, finding the jar) and after it
 * (showing, framing, status bar) is done by the app.
 *
 * parse → volume → geometry sources per state → atlas (only the textures this Schematic needs,
 * reused from the previous load when it has them all) → bake + mesh → Three.js objects.
 */

import { Box3, Sphere, Vector3 } from 'three';
import { planStates, prepareSources, VolumeMesher, type MeshBuffers } from '../../core/mesh/index.ts';
import { buildVolume, parseLitematic } from '../../core/schematic/index.ts';
import { approach, landscapeKey, landscapeVolume, landscapeTint, type OrbitClearance } from '../../core/landscapes.ts';
import { defaultPhoto, type Photo } from '../../core/photo.ts';
import { placeTerrain, readLandscape, terrainBytes } from '../../core/terrain.ts';
import { prepareTerrain } from './terrainCache.ts';
import type { TuffkitApi } from '../../preload/api.ts';
import type { PhotoScene } from '../../scene/photograph.ts';
import type { BlockVolume, ClientJar, Vec3 } from '../../core/types.ts';
import { createShapeLookup, type ShapeLookup } from '../../core/pick/index.ts';
import { BlockMeshObject, PortalMeshObject, readPortalLook } from '../../scene/index.ts';
import { atlasFor, gameAssets } from './pipeline.ts';
import { missingTextures, summaryLines, type LoadReport } from './report.ts';

/** The Target version's game files, as loaded into the window. */
export interface GameFiles {
  readonly targetVersion: string;
  readonly jar: ClientJar;
  /** The whole client jar (a zip). */
  readonly jarBytes: Uint8Array;
}

/** What the status bar and side panel show about the content. Leave out what isn't known. */
export interface ContentInfo {
  /** The Schematic's name (from its metadata, else the file name). */
  readonly name: string;
  /** Size in blocks, x × y × z. */
  readonly size?: Vec3;
  /** Non-air blocks. */
  readonly blockCount?: number;
  readonly regionNames?: readonly string[];
  /** Shown to the user: things the reader or mesher had to work around, one line each. */
  readonly warnings: readonly string[];
  /** Everything the load found, structured. */
  readonly report?: LoadReport;
}

export interface BuiltContent {
  prepareLandscapes(api: TuffkitApi): Promise<void>;
  addTerrain(name: string, bytes: Uint8Array): void;
  snapshotTerrain(name: string, settings: Photo): Uint8Array;
  /** Build the landscape only on demand, then share it between previews and exports. */
  photograph(settings?: Photo, orbit?: OrbitClearance): PhotoScene;
  /** Placed in world coordinates: one block is one unit, +x east, +y up, +z south. */
  readonly object: BlockMeshObject;
  /** The box the content occupies; Views frame its bounding sphere. */
  readonly bounds: Box3;
  /** The merged volume that was meshed (cell (x, y, z) sits at world (x, y, z)), for inspection. */
  readonly volume: BlockVolume;
  /** Block shapes for picking (`core/pick`), from the same models that were drawn. */
  readonly shapes: ShapeLookup;
  readonly info: ContentInfo;
  /**
   * Re-meshes with a visibility mask (one byte per volume cell, non-zero = hidden; see
   * `BlockVolume.cells` for the order), or with everything visible when omitted.
   */
  remesh(hidden?: Uint8Array): void;
  /** Frees this content's GPU resources (shared ones once nothing uses them). */
  dispose(): void;
}

/** May throw (or reject) with a readable message; the app shows it. */
export async function buildContent(schematicBytes: Uint8Array, gameFiles: GameFiles, fileName: string): Promise<BuiltContent> {
  const timings: Record<string, number> = {};
  let mark = performance.now();
  const lap = (stage: string) => {
    const now = performance.now();
    timings[stage] = Math.round((now - mark) * 10) / 10;
    mark = now;
  };

  const schematic = parseLitematic(schematicBytes);
  const volume = buildVolume(schematic);
  lap('parse');

  const assets = gameAssets(gameFiles);
  const plan = planStates(volume, assets.sources, assets.resolver);
  lap('resolve');
  // Entities (minecarts, item frames, paintings, …): drawn once into quads in volume coordinates.
  const entities = await assets.entities.plan(volume);
  lap('entities');

  // Textures made from block-entity data (banner patterns, player skins, sign glyphs).
  const sourceTextures = new Set<string>();
  const runtime = await prepareSources(assets.sources, volume, sourceTextures);
  for (const [id, image] of entities.images) runtime.set(id, image);
  const textures =
    runtime.size === 0 && entities.textures.size === 0 && sourceTextures.size === 0
      ? plan.textures
      : new Set([...plan.textures, ...runtime.keys(), ...entities.textures, ...sourceTextures]);
  lap('prepare');

  const { entry } = atlasFor(assets.source, textures, runtime);
  const release = entry.acquire();
  lap('atlas');

  const mesher = new VolumeMesher(volume, plan.parts, entry.lookup, assets.tint, { bakeCache: entry.bakeCache, entities: entities.meshes });
  lap('bake');
  // Sky and block light over the whole volume; re-meshing with a mask lights it again with the hidden cells as air.
  mesher.light();
  lap('light');
  const buffers = mesher.mesh();
  lap('mesh');

  const [sx, sy, sz] = volume.size;
  const bounds = new Box3(new Vector3(0, 0, 0), new Vector3(sx, sy, sz));
  const sphere = bounds.getBoundingSphere(new Sphere());
  const object = new BlockMeshObject(entry.texture, buffers, sphere);
  // End portal and gateway surfaces, with their own material; only when there are any (hiding cells never adds some).
  const portals = buffers.portals?.quadCount ? new PortalMeshObject(readPortalLook(assets.source), buffers.portals, sphere) : undefined;
  if (portals !== undefined) object.add(portals);
  lap('objects');

  const name = schematic.name.trim() || fileName.replace(/\.litematic$/i, '');
  const report: LoadReport = {
    name,
    size: volume.size,
    blockCount: plan.blockCount,
    regionNames: volume.regionNames,
    readerWarnings: volume.warnings,
    ...versionCheck(schematic.dataVersion, gameFiles.targetVersion, assets.dataVersion),
    unknownBlocks: plan.unknownBlocks,
    notDrawnYet: plan.notDrawnYet,
    noGeometry: plan.noGeometry,
    missingTextures: missingTextures(entry.atlas.missing, [plan.textures, entities.textures, sourceTextures]),
    resolverProblems: plan.problems,
    timings,
    quads: quadCounts(buffers),
    entities: entities.report,
  };
  console.info(
    `tuff-kit: ${name}: ${plan.blockCount} blocks, ${volume.states.length} states, ${plan.textures.size} textures, ` +
      `quads ${JSON.stringify(report.quads)}; ms ${JSON.stringify(timings)}`,
  );
  const warnings = summaryLines(report);
  for (const line of warnings) console.info(`tuff-kit: ${line}`);

  let disposed = false;
  const library = new Map<string, Uint8Array>();
  let cache: Awaited<ReturnType<typeof prepareTerrain>> | undefined;
  function generated(settings: Photo, orbit?: OrbitClearance) {
    const create = () => landscapeVolume(volume, settings, orbit);
    return cache ? cache(landscapeKey(settings, orbit), create) : create();
  }
  // Keep a pair of scenes warm when switching between two compositions or drawing thumbnails.
  const scenes = new Map<string, { mesh: BlockMeshObject; release: () => void; landscape: Photo['landscape'] }>();
  function evict(key: string) {
    const scene = scenes.get(key)!;
    scene.mesh.dispose();
    scene.release();
    scenes.delete(key);
  }
  return {
    async prepareLandscapes(api) { cache = await prepareTerrain(api, schematicBytes).catch(() => undefined); },
    addTerrain(name, bytes) { library.set(name, bytes); },
    snapshotTerrain(name, settings) {
      if (settings.terrain) throw new Error('This landscape is already in the library.');
      const field = generated(settings);
      const origin: Vec3 = [field.origin[0] - Math.floor(volume.size[0] / 2), field.origin[1], field.origin[2] - Math.floor(volume.size[2] / 2)];
      return terrainBytes(name, { field: { ...field, origin }, landscape: settings.landscape }, schematic.dataVersion);
    },
    photograph(settings = defaultPhoto(volume.size), orbit) {
      if (disposed) throw new Error('Open a Schematic first.');
      const key = landscapeKey(settings, orbit);
      let scene = scenes.get(key);
      if (scene) scenes.delete(key);
      else {
        if (scenes.size >= 2) evict(scenes.keys().next().value!);
        const file = settings.terrain && library.get(settings.terrain);
        if (settings.terrain && !file) throw new Error('Missing landscape ' + settings.terrain + '.litematic');
        const imported = file ? readLandscape(file) : undefined;
        const landscape = imported?.landscape ?? settings.landscape;
        const { field, angle } = imported ? placeTerrain(imported.field, volume.size, settings)
          : { field: generated(settings, orbit), angle: 0 };
        const plans = planStates(field, assets.sources, assets.resolver);
        const { entry: atlas } = atlasFor(assets.source, plans.textures);
        const terrain = new VolumeMesher(field, plans.parts, atlas.lookup, landscapeTint(landscape, assets.tint));
        const box = new Box3(new Vector3(), new Vector3(...field.size));
        const next = new BlockMeshObject(atlas.texture, terrain.mesh(), box.getBoundingSphere(new Sphere()));
        next.position.set(...field.origin);
        next.rotation.y = angle;
        scene = { mesh: next, release: atlas.acquire(), landscape };
      }
      scenes.set(key, scene);
      return { house: object, landscape: scene.mesh, size: volume.size, settings: { ...settings, landscape: scene.landscape }, entrance: approach(volume) };
    },
    object,
    bounds,
    volume,
    shapes: createShapeLookup(volume, plan.parts),
    info: { name, size: volume.size, blockCount: plan.blockCount, regionNames: volume.regionNames, warnings, report },
    remesh(hidden) {
      if (disposed) return;
      const next = mesher.mesh(hidden === undefined ? {} : { hidden });
      object.setBuffers(next, sphere);
      portals?.setBuffers(next.portals, sphere);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const key of scenes.keys()) evict(key);
      portals?.dispose();
      object.dispose();
      release();
    },
  };
}

function versionCheck(schematicDataVersion: number, targetVersion: string, targetDataVersion: number | undefined): Pick<LoadReport, 'versionMismatch'> {
  if (targetDataVersion === undefined || schematicDataVersion === 0 || schematicDataVersion === targetDataVersion) return {};
  return { versionMismatch: { schematicDataVersion, targetVersion, targetDataVersion } };
}

function quadCounts(buffers: MeshBuffers): LoadReport['quads'] {
  const [solid, cutout, translucent] = buffers.layers.map((l) => l.quadCount) as [number, number, number];
  return { solid, cutout, translucent };
}
