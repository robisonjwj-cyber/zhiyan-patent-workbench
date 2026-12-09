export type DraftKind = 'claims' | 'specification' | 'abstract'
export type TaskKind = 'facts' | DraftKind | 'research'
export interface SourceDocument { id: string; name: string; text: string; hash: string; importedAt: string; included?: boolean }
export interface Fact { id: string; text: string; sourceId: string; quote: string; confirmed: boolean }
export interface Reference { id: string; title: string; publication: string; url: string; text: string; verified: boolean }
export interface Figure { id: string; title: string; png: string; svg?: string; hash: string; width: number; height: number; abstractFigure: boolean }
export interface Revision { id: string; kind: DraftKind; text: string; createdAt: string; reason: string; contextHash: string }
export interface RunRecord { id: string; task: TaskKind; model: string; createdAt: string; inputTokens: number; outputTokens: number }
export interface Project {
  id: string; name: string; brief: string; createdAt: string; updatedAt: string; isDemo?: boolean
  documents: SourceDocument[]; facts: Fact[]; references: Reference[]; figures: Figure[]
  drafts: Record<DraftKind, string>; draftContexts: Partial<Record<DraftKind, string>>
  history: Revision[]; runs: RunRecord[]; researchNotes: string
}
export interface ProjectSummary { id: string; name: string; updatedAt: string; documents: number; confirmedFacts: number; drafted: number; isDemo?: boolean; error?: string }
export interface ApiSettings { baseUrl: string; model: string; protocol: 'chat' | 'responses'; maxTokens: number; hasKey: boolean; tokenParameter?: 'max_tokens' | 'max_completion_tokens'; streaming?: boolean }
export interface SettingsInput extends Omit<ApiSettings, 'hasKey'> { apiKey?: string; clearKey?: boolean }
export interface Finding { code: string; level: 'error' | 'warning' | 'info'; title: string; detail: string }
export interface ModelResult { text: string; inputTokens: number; outputTokens: number; citations: { title: string; url: string }[] }
export interface Progress { task: TaskKind; text: string }
export interface DesktopAPI {
  listProjects(): Promise<ProjectSummary[]>
  loadProject(id: string): Promise<Project>
  createProject(name: string, brief: string, demo?: boolean): Promise<Project>
  saveProject(project: Project): Promise<Project>
  importDocuments(id: string): Promise<{ project: Project; warnings: string[] }>
  importFigures(id: string): Promise<Project>
  exportDocx(id: string): Promise<string | null>
  exportProject(id: string): Promise<string | null>
  importProject(): Promise<Project | null>
  getSettings(): Promise<ApiSettings>
  saveSettings(input: SettingsInput): Promise<ApiSettings>
  testConnection(): Promise<string>
  generate(id: string, task: TaskKind): Promise<Project>
  cancel(): Promise<void>
  openExternal(url: string): Promise<void>
  openDataFolder(): Promise<void>
  onProgress(callback: (progress: Progress) => void): () => void
}
declare global { interface Window { desktop: DesktopAPI } }
