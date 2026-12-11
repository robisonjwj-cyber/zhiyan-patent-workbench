import type { FigureSpec, GraphFigureSpec } from './figure-types'
export type McpClient = 'codex' | 'workbuddy'
export type DraftKind = 'claims' | 'specification' | 'abstract'
export type TaskKind = 'facts' | DraftKind | 'research' | 'titles' | 'automatic' | 'review'
export type DocumentRole = 'own' | 'reference' | 'draft' | 'unknown'
export interface SourceDocument { id: string; name: string; text: string; hash: string; importedAt: string; included?: boolean; role?: DocumentRole; pages?: { page: number; text: string }[]; clarificationId?: string }
export interface SourceSegment { id: string; sourceId: string; sourceName: string; text: string; role: DocumentRole; start: number; end: number; page?: number }
export interface Fact { id: string; text: string; sourceId: string; quote: string; confirmed: boolean; verification?: 'matched' | 'unmatched' | 'manual'; segmentId?: string; sourceRole?: DocumentRole; page?: number; issue?: string }
export interface EvidenceIssue { id: string; text: string; quote: string; sourceId: string; segmentId?: string; reason: string; createdAt: string }
export interface TitleCandidate { title: string; rationale: string }
export interface TitleBatch { id: string; candidates: TitleCandidate[]; instructions: string; createdAt: string }
export interface InnovationPlan { technicalField: string; problem: string; solution: string; contribution: string; effects: string[]; steps: string[]; missingInfo: string[]; sourceIds: string[]; documentRoles?: { sourceId: string; role: DocumentRole }[] }
export interface JobInfo { id: string; projectId: string; task: TaskKind; status: 'running' | 'completed' | 'failed' | 'cancelled' | 'paused' | 'awaiting_input'; stage: string; progress: number; message: string; startedAt: string; updatedAt: string; error?: string; exportPath?: string }
export interface QualityIssue { code: string; level: 'error' | 'warning' | 'info'; title: string; detail: string; kind?: DraftKind; location?: string }
export interface QualityAssessment { status: 'needs_clarification' | 'needs_revision' | 'awaiting_review' | 'human_confirmed'; fingerprint: string; checkedAt: string; issues: QualityIssue[]; humanConfirmedAt?: string }
export interface ClarificationQuestion { id: string; question: string; sourceFactIds: string[]; answer?: string; answeredAt?: string; origin?: 'user' | 'mcp' }
export interface Clarifications { sourceHash: string; questions: ClarificationQuestion[] }
export interface RejectedOutput { id: string; stage: string; text: string; reason: string; createdAt: string }
export interface SourceFinding { kind: DraftKind; statement: string; sourceFactIds: string[]; reason: string; questionId?: string }
export interface SourceAudit { fingerprint: string; findings: SourceFinding[] }
export interface WorkflowState { job: JobInfo; completedSteps: string[]; sourceHash: string; resumeHash?: string; logs: { at: string; stage: string; message: string }[]; report?: string; sections?: Record<string, string>; pendingOutput?: { stage: string; text: string; reason: string }; searchRequested?: boolean; instructions?: string }
export interface WorkflowOptions { resume?: boolean; search?: boolean; instructions?: string }
export interface ModelCapability { id: string; maxOutputTokens?: number; contextWindow?: number }
export interface McpStatus { enabled: boolean; endpoint?: string; token?: string; clientConfig?: string; port?: number }
export interface SkillInfo { name: string; version: string; license: string; features: string[] }
export interface Reference { id: string; title: string; publication: string; url: string; text: string; verified: boolean }
export interface Figure { id: string; title: string; png: string; svg?: string; hash: string; width: number; height: number; abstractFigure: boolean; spec?: FigureSpec }
export interface Revision { id: string; kind: DraftKind; text: string; createdAt: string; reason: string; contextHash: string }
export interface RunRecord { id: string; task: TaskKind; model: string; createdAt: string; inputTokens: number; outputTokens: number }
export interface Project {
  id: string; name: string; brief: string; createdAt: string; updatedAt: string; isDemo?: boolean
  documents: SourceDocument[]; facts: Fact[]; references: Reference[]; figures: Figure[]
  drafts: Record<DraftKind, string>; draftContexts: Partial<Record<DraftKind, string>>
  history: Revision[]; runs: RunRecord[]; researchNotes: string
  title?: string; titleCandidates?: TitleCandidate[]; titleHistory?: TitleBatch[]; innovation?: InnovationPlan
  extractionIssues?: EvidenceIssue[]; workflow?: WorkflowState; draftMode?: 'reviewed' | 'automatic'
  quality?: QualityAssessment; clarifications?: Clarifications; rejectedOutputs?: RejectedOutput[]
  sourceAudit?: SourceAudit
  reviewIssues?: { fingerprint: string; issues: QualityIssue[] }
  clarificationHistory?: Clarifications[]
  qualityReport?: string
}
export interface ProjectSummary { id: string; name: string; updatedAt: string; documents: number; confirmedFacts: number; drafted: number; isDemo?: boolean; error?: string }
export interface ApiSettings { baseUrl: string; model: string; protocol: 'chat' | 'responses'; maxTokens: number; hasKey: boolean; tokenParameter?: 'max_tokens' | 'max_completion_tokens'; streaming?: boolean; requestTimeoutSeconds?: number; modelMaxOutputTokens?: number; contextWindow?: number }
export interface SettingsInput extends Omit<ApiSettings, 'hasKey'> { apiKey?: string; clearKey?: boolean }
export interface Finding { code: string; level: 'error' | 'warning' | 'info'; title: string; detail: string }
export interface ModelResult { text: string; inputTokens: number; outputTokens: number; citations: { title: string; url: string }[] }
export interface Progress { task: TaskKind; text: string; stage?: string; progress?: number }
export interface DesktopAPI {
  listProjects(): Promise<ProjectSummary[]>
  loadProject(id: string): Promise<Project>
  createProject(name: string, brief: string, demo?: boolean): Promise<Project>
  saveProject(project: Project): Promise<Project>
  deleteProject(id: string): Promise<{ archivePath: string }>
  importDocuments(id: string): Promise<{ project: Project; warnings: string[] }>
  importDroppedDocuments(id: string, files: File[]): Promise<{ project: Project; warnings: string[] }>
  importFigures(id: string): Promise<Project>
  exportDocx(id: string): Promise<string | null>
  exportProject(id: string): Promise<string | null>
  importProject(): Promise<Project | null>
  getSettings(): Promise<ApiSettings>
  saveSettings(input: SettingsInput): Promise<ApiSettings>
  testConnection(): Promise<string>
  generate(id: string, task: TaskKind, instructions?: string): Promise<Project>
  startWorkflow(id: string, options?: WorkflowOptions): Promise<JobInfo>
  getTask(id: string): Promise<JobInfo>
  cancelTask(id: string): Promise<void>
  answerClarifications(id: string, answers: { id: string; answer: string }[], sourceHash: string): Promise<Project>
  confirmQuality(id: string, fingerprint: string): Promise<Project>
  getModels(): Promise<ModelCapability[]>
  getMcpStatus(): Promise<McpStatus>
  copyMcpConfig(client: McpClient): Promise<void>
  renderFigure(spec: FigureSpec): Promise<Figure>
  layoutFigure(spec: GraphFigureSpec): Promise<GraphFigureSpec>
  exportFigure(id: string, figureId: string, format: 'svg' | 'json' | 'pdf' | 'png'): Promise<string | null>
  setMcpEnabled(enabled: boolean): Promise<McpStatus>
  getSkillInfo(): Promise<SkillInfo>
  onProjectChanged(callback: (id: string) => void): () => void
  cancel(): Promise<void>
  openExternal(url: string): Promise<void>
  openDataFolder(): Promise<void>
  onProgress(callback: (progress: Progress) => void): () => void
}
declare global { interface Window { desktop: DesktopAPI } }
