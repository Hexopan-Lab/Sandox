import type { AppIconId } from './appIcons'
import type { ThemeMode } from './themes'

export type { AppIconId, ThemeMode }

export interface TreeNode {
  name: string
  path: string
  type: 'file' | 'dir'
  children?: TreeNode[]
}

export interface Settings {
  theme: ThemeMode
  appIcon: AppIconId
  editorFontSize: number
  livePreview: boolean
  attachments: string
  recentVaults: string[]
  lastVault: string | null
}

export interface SettingsPatch {
  theme?: ThemeMode
  appIcon?: AppIconId
  editorFontSize?: number
  livePreview?: boolean
  attachments?: string
}

export interface SearchHit {
  path: string
  line: number
  text: string
  page?: number
}

export interface Passage {
  path: string
  locator: string | null
  text: string
  score: number
}

export interface Mention {
  path: string
  line: number
  column: number
  match: string
  text: string
}

export interface NoteVersion {
  at: number
  size: number
}

export interface BrainStatus {
  available: boolean
  reason: string | null
}

export type BrainEvent =
  | { id: number; type: 'text'; text: string }
  | { id: number; type: 'done' }
  | { id: number; type: 'error'; message: string }

export interface AskReply {
  sources: Passage[]
  coverage: { used: number; total: number } | null
}

export interface TaskItem {
  line: number
  text: string
  done: boolean
}

export interface LinkRef {
  target: string
  fragment: string | null
  embed: boolean
}

export interface NoteIndexEntry {
  path: string
  title: string
  links: string[]
  refs: LinkRef[]
  tags: string[]
  aliases: string[]
  tasks: TaskItem[]
}

export interface Snapshot {
  tree: TreeNode[]
  index: NoteIndexEntry[]
  meta: FileMeta[]
}

// `version` identifies the exact text that was read, so a later save can tell whether the file has changed since.
export interface DocFile {
  content: string
  version: string
  readOnly: boolean
}

export interface WriteResult {
  version: string
  conflict: string | null
}

export interface NoteUpdate {
  note: NoteIndexEntry | null
  meta: FileMeta
}

export type EdgeType = 'link' | 'embed' | 'transcript'

export interface GraphNode {
  id: string
  kind: string
  title: string
  tags: string[]
  aliases: string[]
  size: number
  modified: string
}

export interface GraphEdge {
  source: string
  target: string
  type: EdgeType
  locator: string | null
}

export interface VaultGraph {
  vault: string
  generated: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  unresolved: { source: string; target: string }[]
}

export interface McpConfig {
  command: string
  args: string[]
  env: Record<string, string>
}

export interface FileMeta {
  path: string
  size: number
  mtime: number
  created: number
}

export interface DocxContent {
  html: string
  text: string
}

export interface VaultInfo {
  root: string
  name: string
}

export interface TexResult {
  ok: boolean
  engine: string | null
  pdf: string | null
  log: string
}

export interface SandoxApi {
  platform: string
  vault: {
    open(): Promise<VaultInfo | null>
    create(): Promise<VaultInfo | null>
    load(root: string): Promise<VaultInfo>
    snapshot(rescan?: boolean): Promise<Snapshot>
    readText(path: string): Promise<string>
    readDoc(path: string): Promise<DocFile>
    readBinary(path: string): Promise<Uint8Array>
    writeText(path: string, content: string, base?: string, keep?: boolean): Promise<WriteResult>
    createText(path: string, content: string): Promise<boolean>
    entry(path: string): Promise<NoteUpdate | null>
    versions(path: string): Promise<NoteVersion[]>
    readVersion(path: string, at: number): Promise<string>
    mentions(path: string): Promise<Mention[]>
    unreadPdfs(): Promise<string[]>
    pdfPages(path: string): Promise<string[] | null>
    keepPdfPages(path: string, pages: string[]): Promise<void>
    attach(name: string, bytes: Uint8Array): Promise<string>
    mkdir(path: string): Promise<void>
    rename(from: string, to: string): Promise<string[]>
    trash(path: string): Promise<void>
    exists(path: string): Promise<boolean>
    reveal(path: string): Promise<void>
    openExternal(path: string): Promise<void>
    search(query: string): Promise<SearchHit[]>
    docx(path: string): Promise<DocxContent>
    exportGraph(): Promise<string>
    importDialog(dir: string): Promise<string[]>
    importPaths(paths: string[], dir: string): Promise<string[]>
    pathForFile(file: File): string
    onChanged(listener: (paths: string[]) => void): () => void
  }
  settings: {
    get(): Promise<Settings>
    update(patch: SettingsPatch): Promise<Settings>
  }
  tex: {
    engine(): Promise<string | null>
    compile(path: string): Promise<TexResult>
  }
  brain: {
    status(): Promise<BrainStatus>
    ask(id: number, question: string, only: string | null, history: { question: string; answer: string }[]): Promise<AskReply>
    stop(id: number): Promise<void>
    onEvent(listener: (event: BrainEvent) => void): () => void
  }
  openUrl(url: string): Promise<void>
  onCommand(listener: (id: string) => void): () => void
  mcpConfig(): Promise<McpConfig | null>
  onFlush(listener: () => Promise<string[]>): () => void
}
