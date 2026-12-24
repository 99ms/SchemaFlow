export type ProjectPreferences = { autosave: boolean; grid: boolean; snap: boolean; minimap: boolean }
export type Theme = 'dark' | 'light' | 'amoled'
export type User = { id: string; email: string; csrf: string; preferences: { theme: Theme } }
export type Column = {
  id: string; name: string; type: string; parameters: number[]; nullable: boolean
  default: string | null; identity: 'ALWAYS' | 'BY DEFAULT' | null; description: string
}
export type Action = 'NO ACTION' | 'RESTRICT' | 'CASCADE' | 'SET NULL' | 'SET DEFAULT'
export const actions: Action[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT']
export type Constraint = {
  id: string; name: string; kind: 'primary' | 'unique' | 'check' | 'foreign'
  columns: string[]; expression: string | null; target: string | null; target_columns: string[]
  on_delete: Action; on_update: Action
}
export type Index = { id: string; name: string; unique: boolean; columns: { column: string; order: 'ASC' | 'DESC' }[] }
export type Table = { id: string; name: string; namespace: string; description: string; columns: Column[]; constraints: Constraint[]; indexes: Index[] }
export type Schema = { format_version: 1; dialect: 'postgresql'; namespaces: string[]; tables: Table[] }
export type Layout = Record<string, { x: number; y: number }>
export type Working = { schema: Schema; layout: Layout }
export type ProjectMeta = {
  id: string; name: string; description: string; dialect: 'postgresql'; revision: number
  preferences: ProjectPreferences; updated_at: string; created_at: string
}
export type Project = ProjectMeta & Working
export type ProjectSummary = ProjectMeta & { table_count: number; version_count: number }
export type Version = { id: string; number: number; name: string; description: string; created_at: string; content_hash: string }
export type Dashboard = { projects: number; tables: number; versions: number; projects_with_errors: number
  recent: ProjectSummary[]; recent_versions: (Version & { project_id: string; project_name: string })[] }
export type Issue = {
  code: string; severity: 'error' | 'warning' | 'suggestion'; table_id: string; column_id: string | null
  element_id: string | null
  description: string; explanation: string; resolution: string
}
export type Health = {
  tables: number; columns: number; relationships: number; constraints: number; indexes: number
  errors: number; warnings: number; missing_primary_keys: number; missing_fk_indexes: number
  connectivity: { id: string; name: string; count: number }[]; issues: Issue[]
}
export type Diagnostic = { line: number; message: string; statement: string }
export type ImportPreview = { schema: Schema; health: Health; errors: Diagnostic[]; unsupported: Diagnostic[] }
export type Example = { id: string; name: string; description: string; tables: number }
export type Risk = 'Low risk' | 'Requires review' | 'Potentially destructive' | 'Blocked or unsupported'
export type Change = { kind: string; name: string; table: string; change: 'added' | 'modified' | 'removed'
  before: unknown; after: unknown; fields: string[]; risk: Risk }
export type Comparison = { changes: Change[]; summary: Record<Change['change'], number>
  relationships: { id: string; name: string; source: string; target: string }[]
  ambiguous: { kind: string; table?: string; before: string[]; after: string[] }[] }
export type Operation = { number: number; sql: string; object: string; risk: Risk; review: string; preflight: string; depends_on: number[] }
export type Plan = { sql: string | null; operations: Operation[] }
export type Migration = { forward: Plan; reverse: Plan; rollback: string; checklist: string[]; changes: Change[] }
export const types = ['SMALLINT', 'INTEGER', 'BIGINT', 'NUMERIC', 'REAL', 'DOUBLE PRECISION', 'VARCHAR', 'CHAR',
  'TEXT', 'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMPTZ', 'BOOLEAN', 'UUID', 'JSON', 'JSONB', 'BYTEA']
export const typeLabel = (column: Column) => column.type.toLowerCase() + (column.parameters.length ? '(' + column.parameters.join(', ') + ')' : '')
export const qname = (table: Table) => table.namespace + '.' + table.name
export const newId = () => crypto.randomUUID()
export const dateLabel = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
export const preferences: ProjectPreferences = { autosave: true, grid: true, snap: false, minimap: true }

