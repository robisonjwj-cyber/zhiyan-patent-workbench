import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { DesktopAPI, Progress } from '../shared/types'
const api: DesktopAPI = {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  loadProject: id => ipcRenderer.invoke('projects:load', id),
  createProject: (name, brief, demo) => ipcRenderer.invoke('projects:create', name, brief, demo),
  saveProject: project => ipcRenderer.invoke('projects:save', project),
  deleteProject: id => ipcRenderer.invoke('projects:delete', id),
  importDocuments: id => ipcRenderer.invoke('documents:import', id),
  importDroppedDocuments: (id, files) => {
    const paths = files.map(file => webUtils.getPathForFile(file))
    if (paths.some(path => !path)) return Promise.reject(new Error('请从资源管理器拖入本机文件'))
    return ipcRenderer.invoke('documents:drop', id, paths)
  },
  importFigures: id => ipcRenderer.invoke('figures:import', id),
  exportDocx: id => ipcRenderer.invoke('export:docx', id),
  exportProject: id => ipcRenderer.invoke('export:project', id),
  importProject: () => ipcRenderer.invoke('projects:import'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: input => ipcRenderer.invoke('settings:save', input),
  testConnection: () => ipcRenderer.invoke('settings:test'),
  generate: (id, task, instructions) => ipcRenderer.invoke('model:generate', id, task, instructions),
  startWorkflow: (id, options) => ipcRenderer.invoke('workflow:start', id, options),
  getTask: id => ipcRenderer.invoke('workflow:task', id),
  cancelTask: id => ipcRenderer.invoke('workflow:cancel', id),
  answerClarifications: (id, answers, sourceHash) => ipcRenderer.invoke('quality:answer', id, answers, sourceHash),
  confirmQuality: (id, fingerprint) => ipcRenderer.invoke('quality:confirm', id, fingerprint),
  getModels: () => ipcRenderer.invoke('settings:models'),
  getMcpStatus: () => ipcRenderer.invoke('mcp:status'),
  copyMcpConfig: client => ipcRenderer.invoke('mcp:copyConfig', client),
  renderFigure: spec => ipcRenderer.invoke('figures:render', spec),
  layoutFigure: spec => ipcRenderer.invoke('figures:layout', spec),
  exportFigure: (id, figureId, format) => ipcRenderer.invoke('figures:export', id, figureId, format),
  setMcpEnabled: enabled => ipcRenderer.invoke('mcp:toggle', enabled),
  getSkillInfo: () => ipcRenderer.invoke('skills:info'),
  onProjectChanged: callback => { const listener = (_event: Electron.IpcRendererEvent, id: string) => callback(id); ipcRenderer.on('projects:changed', listener); return () => ipcRenderer.removeListener('projects:changed', listener) },
  cancel: () => ipcRenderer.invoke('model:cancel'),
  openExternal: url => ipcRenderer.invoke('system:openExternal', url),
  openDataFolder: () => ipcRenderer.invoke('system:openDataFolder'),
  onProgress: callback => { const listener = (_event: Electron.IpcRendererEvent, data: Progress) => callback(data); ipcRenderer.on('model:progress', listener); return () => ipcRenderer.removeListener('model:progress', listener) }
}
contextBridge.exposeInMainWorld('desktop', api)
