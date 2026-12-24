import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { Channel, type OpenedSchematic, type TuffkitApi, type WorkspaceChange } from './api.ts';

function subscribe<A extends unknown[]>(channel: string, listener: (...args: A) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]): void => listener(...(args as A));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: TuffkitApi = {
  ready: () => ipcRenderer.invoke(Channel.ready),
  launchInfo: () => ipcRenderer.invoke(Channel.launchInfo),
  showOpenDialog: () => ipcRenderer.invoke(Channel.showOpenDialog),
  openPath: (path) => ipcRenderer.invoke(Channel.openPath, path),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onOpenSchematic: (listener) => subscribe<[OpenedSchematic]>(Channel.openSchematic, listener),
  onGameFilesProgress: (listener) => subscribe<[number, number | undefined]>(Channel.gameFilesProgress, listener),
  submitShot: (index, bytes) => ipcRenderer.invoke(Channel.submitShot, index, bytes),
  failShot: (message) => ipcRenderer.invoke(Channel.failShot, message),
  fetchSkin: (request) => ipcRenderer.invoke(Channel.fetchSkin, request),
  listViews: () => ipcRenderer.invoke(Channel.listViews),
  saveView: (view, replace) => ipcRenderer.invoke(Channel.saveView, view, replace),
  renameView: (file, name, replace) => ipcRenderer.invoke(Channel.renameView, file, name, replace),
  deleteView: (file) => ipcRenderer.invoke(Channel.deleteView, file),
  saveImage: (png, suggestedName, source) => ipcRenderer.invoke(Channel.saveImage, png, suggestedName, source),
  terrainCache: (id, entry) => ipcRenderer.invoke(Channel.terrainCache, id, entry),
  studioLoad: ref => ipcRenderer.invoke(Channel.studioLoad, ref),
  publication: (ref, action) => ipcRenderer.invoke(Channel.publication, ref, action),
  releaseSettings: action => ipcRenderer.invoke(Channel.releaseSettings,action),
  releaseCredit: value => ipcRenderer.invoke(Channel.releaseCredit,value),
  studioTerrain: (ref, action) => ipcRenderer.invoke(Channel.studioTerrain, ref, action),
  studioSave: (ref, photo, replace) => ipcRenderer.invoke(Channel.studioSave, ref, photo, replace),
  studioExport: (ref, output, png) => ipcRenderer.invoke(Channel.studioExport, ref, output, png),
  studioOrbit: (ref, orbit, mp4) => ipcRenderer.invoke(Channel.studioOrbit, ref, orbit, mp4),
  studioFolder: ref => ipcRenderer.invoke(Channel.studioFolder, ref),
  appInfo: () => ipcRenderer.invoke(Channel.appInfo),
  getWorkspace: () => ipcRenderer.invoke(Channel.getWorkspace),
  chooseWorkspace: () => ipcRenderer.invoke(Channel.chooseWorkspace),
  setWorkspace: (dir) => ipcRenderer.invoke(Channel.setWorkspace, dir),
  setUpWorkspace: () => ipcRenderer.invoke(Channel.setUpWorkspace),
  onWorkspaceChange: (listener) => subscribe<[WorkspaceChange]>(Channel.workspaceChange, listener),
  readWorkspace: () => ipcRenderer.invoke(Channel.readWorkspace),
  listFamilies: () => ipcRenderer.invoke(Channel.listFamilies),
  readPalette: (name) => ipcRenderer.invoke(Channel.readPalette, name),
  savePalette: (palette, replace) => ipcRenderer.invoke(Channel.savePalette, palette, replace),
  createBuild: (brief) => ipcRenderer.invoke(Channel.createBuild, brief),
  updateBrief: (brief) => ipcRenderer.invoke(Channel.updateBrief, brief),
  chooseReferencePictures: () => ipcRenderer.invoke(Channel.chooseReferencePictures),
  readReference: (build, reference) => ipcRenderer.invoke(Channel.readReference, build, reference),
  readNotes: (build, version) => ipcRenderer.invoke(Channel.readNotes, build, version),
  readFeedback: (build, version) => ipcRenderer.invoke(Channel.readFeedback, build, version),
  writeFeedback: (build, version, text) => ipcRenderer.invoke(Channel.writeFeedback, build, version, text),
  openVersion: (build, version) => ipcRenderer.invoke(Channel.openVersion, build, version),
  readValidation: ref => ipcRenderer.invoke(Channel.validation, ref, 'read'),
  retestVersion: ref => ipcRenderer.invoke(Channel.validation, ref, 'retest'),
  openValidationEvidence: (ref, started) => ipcRenderer.invoke(Channel.validation, ref, 'open', started),
  getPrompt: (build, kind) => ipcRenderer.invoke(Channel.getPrompt, build, kind),
  copyPrompt: (build, kind) => ipcRenderer.invoke(Channel.copyPrompt, build, kind),
  readThumbnail: (build, version) => ipcRenderer.invoke(Channel.readThumbnail, build, version),
};

contextBridge.exposeInMainWorld('tuffkit', api);
