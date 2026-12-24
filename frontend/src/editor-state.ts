import { createStore } from 'zustand/vanilla'
import { newId, qname, type Column, type Constraint, type Layout, type Schema, type Table, type Working } from './model'

type Mutation = (draft: Working) => void
type Editor = {
  working: Working; persisted: Working; past: Working[]; future: Working[]; revision: number
  selected: string[]; edge: string | null; column: string | null; collapsed: string[]
  clipboard: Working | null
  change: (mutate: Mutation) => void; undo: () => void; redo: () => void
  select: (ids: string[], column?: string | null) => void; selectEdge: (id: string) => void
  saved: (working: Working, revision: number) => void
  replace: (working: Working, revision: number) => void
  toggleCollapsed: (id: string) => void; copy: () => void; paste: () => void
}

export function createEditor(working: Working, revision: number) {
  return createStore<Editor>()((set, get) => ({
    working, persisted: working, revision, past: [], future: [], selected: [], edge: null,
    column: null, collapsed: [], clipboard: null,
    change: mutate => set(state => {
      const next = structuredClone(state.working)
      mutate(next)
      if (JSON.stringify(next) === JSON.stringify(state.working)) return state
      const previous = state.working.schema
      const oldTables = new Map(previous.tables.map(table => [table.id, table]))
      next.schema.tables = next.schema.tables.map(table => {
        const old = oldTables.get(table.id)
        return old && JSON.stringify(old) === JSON.stringify(table) ? old : table
      })
      if (next.schema.tables.length === previous.tables.length &&
        next.schema.tables.every((table, i) => table === previous.tables[i]) &&
        JSON.stringify(next.schema.namespaces) === JSON.stringify(previous.namespaces)) next.schema = previous
      return { working: next, past: [...state.past.slice(-39), state.working], future: [] }
    }),
    undo: () => set(state => state.past.length ? { working: state.past.at(-1)!,
      past: state.past.slice(0, -1), future: [state.working, ...state.future] } : state),
    redo: () => set(state => state.future.length ? { working: state.future[0],
      future: state.future.slice(1), past: [...state.past, state.working] } : state),
    select: (selected, column = null) => set({ selected, column, edge: null }),
    selectEdge: edge => set({ edge, selected: [], column: null }),
    saved: (persisted, revision) => set({ persisted, revision }),
    replace: (working, revision) => set({ working, persisted: working, revision, past: [], future: [], selected: [],
      edge: null, column: null, clipboard: null, collapsed: [] }),
    toggleCollapsed: id => set(state => ({ collapsed: state.collapsed.includes(id) ? state.collapsed.filter(i => i !== id) : [...state.collapsed, id] })),
    copy: () => {
      const { selected, working } = get()
      const tables = working.schema.tables.filter(table => selected.includes(table.id))
      if (tables.length) set({ clipboard: { schema: { ...working.schema, tables }, layout: working.layout } })
    },
    paste: () => {
      const { clipboard, change } = get()
      if (!clipboard) return
      let selected: string[] = []
      change(draft => { selected = duplicateTables(draft, clipboard.schema.tables, clipboard.layout) })
      set({ selected, edge: null, column: null })
    },
  }))
}

export function uniqueName(base: string, used: Iterable<string>) {
  const occupied = new Set(used)
  const encoder = new TextEncoder()
  const fit = (suffix: string) => {
    let prefix = ''
    for (const character of base) {
      if (encoder.encode(prefix + character + suffix).length > 63) break
      prefix += character
    }
    return prefix + suffix
  }
  let candidate = fit('')
  let count = 2
  while (occupied.has(candidate)) candidate = fit('_' + count++)
  return candidate
}

export const newColumn = (used: string[]): Column => ({
  id: newId(), name: uniqueName('column', used), type: 'INTEGER', parameters: [], nullable: true,
  default: null, identity: null, description: '',
})
export const newKey = (kind: Constraint['kind'], name: string): Constraint => ({
  id: newId(), name, kind, columns: [], expression: null, target: null, target_columns: [],
  on_delete: 'NO ACTION', on_update: 'NO ACTION',
})

export function layoutTables(schema: Schema): Layout {
  const layout: Layout = {}
  const offsets = [0, 0, 0]
  schema.tables.forEach((table, i) => {
    const column = i % offsets.length
    layout[table.id] = { x: column * 300, y: offsets[column] }
    offsets[column] += Math.max(210, 115 + table.columns.length * 23)
  })
  return layout
}

// CHECK expressions support unqualified references. Match identifier tokens while
// keeping strings and dollar-quoted literals intact.
export function editCheck(value: string, oldName: string, newName?: string) {
  const tokens = /[eE]'(?:''|\\.|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|[A-Za-z_][A-Za-z0-9_$]*/g
  let references = false
  const result = value.replace(tokens, (token, index: number) => {
    if (token.includes("'") || value.slice(index + token.length).trimStart().startsWith('(') ||
      value.slice(0, index).trimEnd().endsWith('::')) return token
    const name = token.startsWith('"') ? token.slice(1, -1).replace(/""/g, '"') : token.toLowerCase()
    if (name !== oldName) return token
    references = true
    return newName ? '"' + newName.replaceAll('"', '""') + '"' : token
  })
  return { references, result }
}

export function duplicateTables(draft: Working, sources: Table[], layout: Layout) {
  const ids = new Map(sources.map(table => [table.id, newId()]))
  const columns = new Map(sources.flatMap(table => table.columns.map(col => [col.id, newId()] as const)))
  const selected = []
  for (const source of sources) {
    const table = structuredClone(source)
    table.id = ids.get(source.id)!
    const used = draft.schema.tables.filter(part => part.namespace === table.namespace)
    table.name = uniqueName(source.name.slice(0, 50) + '_copy', used.map(part => part.name))
    const relationNames = used.flatMap(part => [part.name, ...part.indexes.map(idx => idx.name),
      ...part.constraints.filter(key => key.kind === 'primary' || key.kind === 'unique').map(key => key.name)])
    table.columns.forEach(col => { col.id = columns.get(col.id)! })
    table.constraints = table.constraints.filter(key => key.kind !== 'foreign' || (key.target && ids.has(key.target)))
    table.constraints.forEach(key => {
      key.id = newId()
      key.name = uniqueName((table.name + '_' + key.name).slice(0, 57), relationNames)
      relationNames.push(key.name)
      key.columns = key.columns.map(id => columns.get(id)!)
      key.target = key.target ? ids.get(key.target) ?? null : null
      key.target_columns = key.target_columns.map(id => columns.get(id)!)
    })
    table.indexes.forEach(index => {
      index.id = newId()
      index.name = uniqueName((table.name + '_' + index.name).slice(0, 57), relationNames)
      relationNames.push(index.name)
      index.columns.forEach(part => { part.column = columns.get(part.column)! })
    })
    const position = layout[source.id] ?? { x: 0, y: 0 }
    const offset = 32 * (draft.schema.tables.filter(part => part.name.startsWith(source.name + '_copy')).length + 1)
    draft.layout[table.id] = { x: position.x + offset, y: position.y + offset }
    draft.schema.tables.push(table)
    selected.push(table.id)
  }
  return selected
}

export function dependencies(schema: Schema, ids: string[], column?: string) {
  const result: string[] = []
  for (const table of schema.tables) {
    for (const key of table.constraints) {
      if (column
        ? ((ids.includes(table.id) && (key.columns.includes(column) || (key.kind === 'check' &&
            editCheck(key.expression || '', table.columns.find(item => item.id === column)?.name || '').references))) ||
           (key.target && ids.includes(key.target) && key.target_columns.includes(column)))
        : (ids.includes(table.id) || (key.target && ids.includes(key.target)))) {
        result.push(qname(table) + ' · ' + key.name)
      }
    }
    for (const index of table.indexes) {
      if (ids.includes(table.id) && (!column || index.columns.some(part => part.column === column))) {
        result.push(qname(table) + ' · ' + index.name)
      }
    }
  }
  return result
}

export function removeElements(draft: Working, ids: string[], column?: string) {
  if (!column) {
    draft.schema.tables = draft.schema.tables.filter(table => !ids.includes(table.id))
    for (const id of ids) delete draft.layout[id]
  }
  for (const table of draft.schema.tables) {
    const removed = column && ids.includes(table.id) ? table.columns.find(item => item.id === column) : undefined
    if (column && ids.includes(table.id)) {
      table.columns = table.columns.filter(col => col.id !== column)
      table.indexes = table.indexes.filter(index => !index.columns.some(part => part.column === column))
    }
    table.constraints = table.constraints.filter(key => column
      ? !((ids.includes(table.id) && (key.columns.includes(column) || (key.kind === 'check' &&
          removed && editCheck(key.expression || '', removed.name).references))) ||
          (key.target && ids.includes(key.target) && key.target_columns.includes(column)))
      : !(key.target && ids.includes(key.target)))
  }
}

export function removeKey(draft: Working, tableId: string, keyId: string) {
  const table = draft.schema.tables.find(part => part.id === tableId)!
  const key = table.constraints.find(part => part.id === keyId)
  if (!key) return
  table.constraints = table.constraints.filter(part => part.id !== keyId)
  if (key.kind !== 'primary' && key.kind !== 'unique') return
  const stillUnique = [...table.constraints.filter(part => part.kind === 'primary' || part.kind === 'unique').map(part => part.columns),
    ...table.indexes.filter(part => part.unique).map(part => part.columns.map(col => col.column))]
  for (const source of draft.schema.tables) {
    source.constraints = source.constraints.filter(part => part.target !== tableId ||
      part.target_columns.length !== key.columns.length ||
      !part.target_columns.every(col => key.columns.includes(col)) ||
      stillUnique.some(cols => cols.length === part.target_columns.length && part.target_columns.every(col => cols.includes(col))))
  }
}

