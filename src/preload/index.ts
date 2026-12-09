import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopAPI, Progress } from '../shared/types'
const api: DesktopAPI = {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  loadProject: id => ipcRenderer.invoke('projects:load', id),
  createProject: (name, brief, demo) => ipcRenderer.invoke('projects:create', name, brief, demo),
  saveProject: project => ipcRenderer.invoke('projects:save', project),
  importDocuments: id => ipcRenderer.invoke('documents:import', id),
  importFigures: id => ipcRenderer.invoke('figures:import', id),
  exportDocx: id => ipcRenderer.invoke('export:docx', id),
  exportProject: id => ipcRenderer.invoke('export:project', id),
  importProject: () => ipcRenderer.invoke('projects:import'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: input => ipcRenderer.invoke('settings:save', input),
  testConnection: () => ipcRenderer.invoke('settings:test'),
  generate: (id, task) => ipcRenderer.invoke('model:generate', id, task),
  cancel: () => ipcRenderer.invoke('model:cancel'),
  openExternal: url => ipcRenderer.invoke('system:openExternal', url),
  openDataFolder: () => ipcRenderer.invoke('system:openDataFolder'),
  onProgress: callback => { const listener = (_event: Electron.IpcRendererEvent, data: Progress) => callback(data); ipcRenderer.on('model:progress', listener); return () => ipcRenderer.removeListener('model:progress', listener) }
}
contextBridge.exposeInMainWorld('desktop', api)
