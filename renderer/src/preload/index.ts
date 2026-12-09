import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { Channel, type OpenedSchematic, type TuffkitApi } from './api';

function subscribe<A extends unknown[]>(channel: string, listener: (...args: A) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]): void => listener(...(args as A));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: TuffkitApi = {
  ready: () => ipcRenderer.invoke(Channel.ready),
  showOpenDialog: () => ipcRenderer.invoke(Channel.showOpenDialog),
  openPath: (path) => ipcRenderer.invoke(Channel.openPath, path),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onOpenSchematic: (listener) => subscribe<[OpenedSchematic]>(Channel.openSchematic, listener),
  onGameFilesProgress: (listener) => subscribe<[number, number | undefined]>(Channel.gameFilesProgress, listener),
  submitShot: (png) => ipcRenderer.invoke(Channel.submitShot, png),
  failShot: (message) => ipcRenderer.invoke(Channel.failShot, message),
  fetchSkin: (request) => ipcRenderer.invoke(Channel.fetchSkin, request),
  listViews: () => ipcRenderer.invoke(Channel.listViews),
  saveView: (view, replace) => ipcRenderer.invoke(Channel.saveView, view, replace),
  renameView: (file, name, replace) => ipcRenderer.invoke(Channel.renameView, file, name, replace),
  deleteView: (file) => ipcRenderer.invoke(Channel.deleteView, file),
  saveImage: (png, suggestedName) => ipcRenderer.invoke(Channel.saveImage, png, suggestedName),
  appInfo: () => ipcRenderer.invoke(Channel.appInfo),
};

contextBridge.exposeInMainWorld('tuffkit', api);
