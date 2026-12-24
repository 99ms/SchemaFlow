import { Background, BackgroundVariant, BaseEdge, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider,
  getBezierPath, useReactFlow, useStore as useFlowStore, type Connection, type Edge, type EdgeProps, type Node, type NodeChange, type NodeProps } from '@xyflow/react'
import { Activity, ArrowDownToLine, ArrowUpFromLine, Braces, ChevronDown, ChevronRight, CircleCheck, CircleDot, CloudUpload, Crosshair, Expand,
  GitBranch, Grid2X2, KeyRound, Link2, Maximize2, PanelLeft, PanelRight, Plus, Redo2, Search, Table2, Undo2, Workflow } from 'lucide-react'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, memo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, download } from './api'
import { dependencies, layoutTables, removeElements } from './editor-state'
import { DeleteList, Inspector, TableDialog } from './inspector'
import { qname, typeLabel, type Health, type Table } from './model'
import { useEditor, useProject } from './project-context'
import { Confirm, Empty, ErrorBox, type ConfirmData } from './ui'
import '@xyflow/react/dist/style.css'

type TableNode = Node<{ table: Table; collapsed: boolean; dimmed: boolean; toggle: () => void; selectColumn: (id: string) => void }, 'table'>
type Relation = Edge<{ offset: number; title: string; local: string; remote: string; self: boolean }, 'relation'>

const DiagramTable = memo(function DiagramTable({ data, selected }: NodeProps<TableNode>) {
  const { table, collapsed, dimmed, toggle, selectColumn } = data
  return <div className={'diagram-table' + (selected ? ' diagram-selected' : '') + (dimmed ? ' dimmed' : '')} aria-label={qname(table)}>
    <Handle className="connection-handle" type="target" position={Position.Left}/>
    <header><span className="table-glyph"><Table2 size={15}/></span><div><strong>{table.name}</strong><small>{table.namespace}</small></div>
      <button className="icon nodrag" title={collapsed ? 'Expand table' : 'Collapse table'} aria-label={(collapsed ? 'Expand ' : 'Collapse ') + table.name}
        onClick={event => { event.stopPropagation(); toggle() }}>{collapsed ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}</button></header>
    {!collapsed && <DiagramColumns table={table} selectColumn={selectColumn}/>}
    <footer>{table.columns.length} {table.columns.length === 1 ? 'column' : 'columns'}</footer>
    <Handle className="connection-handle" type="source" position={Position.Right}/>
  </div>
})

const DiagramColumns = memo(function DiagramColumns({ table, selectColumn }: { table: Table; selectColumn: (id: string) => void }) {
  const primary = new Set(table.constraints.filter(key => key.kind === 'primary').flatMap(key => key.columns))
  const foreign = new Set(table.constraints.filter(key => key.kind === 'foreign').flatMap(key => key.columns))
  const unique = new Set([...table.constraints.filter(key => key.kind === 'unique' && key.columns.length === 1).flatMap(key => key.columns),
    ...table.indexes.filter(index => index.unique && index.columns.length === 1).map(index => index.columns[0].column)])
  return <div className="diagram-cols">{table.columns.map(col => <button className="diagram-col nodrag" key={col.id} onClick={event => {
      event.stopPropagation(); selectColumn(col.id)
    }} aria-label={table.name + ' column ' + col.name}>
      <span className="column-symbol">{primary.has(col.id) ? <span title="Primary key"><KeyRound size={13}/></span> :
        foreign.has(col.id) ? <span title="Foreign key"><Link2 size={13}/></span> : <CircleDot size={11}/>}</span>
      <span className="column-name">{col.name}</span>
      {primary.has(col.id) && foreign.has(col.id) && <span className="column-fk" title="Foreign key">FK</span>}
      {unique.has(col.id) && <span className="column-fk" title="Unique">UQ</span>}
      <code>{typeLabel(col)}{col.nullable && <span title="Nullable">?</span>}</code>
    </button>)}
      {!table.columns.length && <div className="node-empty">No columns</div>}
  </div>
})

function DiagramEdge({ data, id, selected, sourceX, sourceY, targetX, targetY, markerEnd, style }: EdgeProps<Relation>) {
  const offset = data?.offset || 0
  const [path, x, y] = getBezierPath({ sourceX, sourceY, sourcePosition: Position.Right, targetX, targetY, targetPosition: Position.Left })
  const loopHeight = Math.min(sourceY, targetY) - 110 - offset
  const line = data?.self
    ? `M ${sourceX} ${sourceY} C ${sourceX + 65} ${sourceY}, ${sourceX + 65} ${loopHeight}, ${sourceX} ${loopHeight} H ${targetX} C ${targetX - 65} ${loopHeight}, ${targetX - 65} ${targetY}, ${targetX} ${targetY}`
    : offset
    ? `M ${sourceX} ${sourceY} C ${sourceX + 80} ${sourceY + offset}, ${targetX - 80} ${targetY + offset}, ${targetX} ${targetY}`
    : path
  return <><title>{data?.title}</title><BaseEdge id={id} path={line} markerEnd={markerEnd} style={style}/>
    {selected && data && <text className="edge-label" x={data.self ? (sourceX + targetX) / 2 : x} y={data.self ? loopHeight - 7 : y + offset * .75 - 7} textAnchor="middle">
      {data.local} → {data.remote}</text>}
  </>
}
const nodeTypes = { table: DiagramTable }
const edgeTypes = { relation: DiagramEdge }

export function Designer() { return <ReactFlowProvider><Board/></ReactFlowProvider> }

function Board() {
  const { base, project, save, saving, error, conflict, reload, store } = useProject()
  const working = useEditor(state => state.working)
  const schema = working.schema
  const dirty = useEditor(state => state.persisted !== state.working)
  const selected = useEditor(state => state.selected)
  const edge = useEditor(state => state.edge)
  const canUndo = useEditor(state => !!state.past.length)
  const canRedo = useEditor(state => !!state.future.length)
  const collapsed = useEditor(state => state.collapsed)
  const [grid, setGrid] = useState(project.preferences.grid)
  const [snap, setSnap] = useState(project.preferences.snap)
  const [mini, setMini] = useState(project.preferences.minimap)
  const [explorer, setExplorer] = useState(true)
  const [inspector, setInspector] = useState(true)
  const [highlight, setHighlight] = useState(false)
  const [newTable, setNewTable] = useState(false)
  const [search, setSearch] = useState('')
  const canvasSearch = useDeferredValue(search.toLowerCase())
  const [confirm, setConfirm] = useState<ConfirmData>()
  const [requestedLink, setRequestedLink] = useState<[string, string] | null>(null)
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({})
  const [dimensions, setDimensions] = useState<Record<string, { width: number; height: number }>>({})
  const [issueExpanded, setIssueExpanded] = useState(false)
  const [debounced, setDebounced] = useState(working)
  const [params] = useSearchParams()
  const focus = params.get('table')
  const focusColumn = params.get('column')
  const searchRef = useRef<HTMLInputElement>(null)
  const flow = useReactFlow<TableNode, Relation>()
  const select = useCallback((id: string, column: string | null = null) => {
    store.getState().select([id], column); setInspector(true)
  }, [store])

  useEffect(() => { const timer = setTimeout(() => setDebounced(working), 440); return () => clearTimeout(timer) }, [working])
  const health = useQuery({ queryKey: ['draft-health', base, debounced.schema], queryFn: () =>
    api<Health>(base + '/health', 'POST', { schema: debounced.schema }), staleTime: 30000 })
  useEffect(() => {
    const focused = store.getState().working.schema.tables.find(table => table.id === focus)
    if (!focused) return
    select(focused.id, focusColumn)
    const timer = setTimeout(() => { void flow.fitView({ nodes: [{ id: focused.id }], maxZoom: 1, padding: .4 }) }, 170)
    return () => clearTimeout(timer)
  }, [flow, focus, focusColumn, select, store])

  const remove = useCallback(() => {
    const current = store.getState()
    if (current.edge) {
      const id = current.edge
      const owner = current.working.schema.tables.find(table => table.constraints.some(key => key.id === id))
      const key = owner?.constraints.find(row => row.id === id)
      if (owner && key) setConfirm({ title: 'Delete relationship?', label: 'Delete relationship', body: key.name,
        run: () => {
          current.change(draft => {
            const target = draft.schema.tables.find(table => table.id === owner.id)!
            target.constraints = target.constraints.filter(row => row.id !== id)
          }); current.select([])
        } })
      return
    }
    const ids = current.selected.filter(id => current.working.schema.tables.some(table => table.id === id))
    if (!ids.length) return
    const column = ids.length === 1 && current.working.schema.tables.find(table => table.id === ids[0])?.columns.find(item => item.id === current.column)
    if (column) {
      setConfirm({ title: 'Delete column ' + column.name + '?', label: 'Delete column',
        body: <DeleteList title={'Remove ' + column.name + ' from the working schema.'} impacts={dependencies(current.working.schema, ids, column.id)}/>,
        run: () => { current.change(draft => removeElements(draft, ids, column.id)); current.select(ids) } })
      return
    }
    setConfirm({ title: ids.length === 1 ? 'Delete selected table?' : 'Delete selected tables?', label: 'Delete selection',
      body: <DeleteList title={ids.length + ' selected table(s) will be removed.'} impacts={dependencies(current.working.schema, ids)}/>,
      run: () => { current.change(draft => removeElements(draft, ids)); current.select([]) } })
  }, [store])
  useEffect(() => {
    const hotkey = (event: KeyboardEvent) => {
      if (!(event.target instanceof HTMLElement) || event.target.closest('input, textarea, select, [contenteditable], dialog')) return
      if (newTable || confirm || requestedLink) return
      const chord = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (chord && ['z', 'y', 's', 'f', 'c', 'v'].includes(key)) {
        event.preventDefault()
        const state = store.getState()
        if (key === 'z') { if (event.shiftKey) state.redo(); else state.undo() }
        if (key === 'y') state.redo()
        if (key === 's') void save().catch(() => undefined)
        if (key === 'f') { setExplorer(true); setTimeout(() => searchRef.current?.focus(), 0) }
        if (key === 'c') state.copy()
        if (key === 'v') state.paste()
      } else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove() }
      else if (event.key === 'Escape') store.getState().select([])
    }
    window.addEventListener('keydown', hotkey)
    return () => window.removeEventListener('keydown', hotkey)
  }, [confirm, newTable, remove, requestedLink, save, store])

  const selectedSet = useMemo(() => new Set(selected), [selected])
  const connected = useMemo(() => {
    const all = new Set(selected)
    for (const table of schema.tables) for (const key of table.constraints) {
      if (key.target && (selectedSet.has(table.id) || selectedSet.has(key.target))) { all.add(table.id); all.add(key.target) }
    }
    return all
  }, [schema, selected, selectedSet])
  const byId = useMemo(() => new Map(schema.tables.map(table => [table.id, table])), [schema])
  const callbacks = useMemo(() => new Map(schema.tables.map(table => [table.id, {
    toggle: () => store.getState().toggleCollapsed(table.id), selectColumn: (id: string) => select(table.id, id),
  }])), [schema.tables, select, store])
  const nodes = useMemo<TableNode[]>(() => schema.tables.map(table => ({
    id: table.id, type: 'table', position: positions[table.id] || working.layout[table.id] || { x: 0, y: 0 },
    measured: dimensions[table.id],
    data: { table, collapsed: collapsed.includes(table.id), dimmed: (highlight && !!selected.length && !connected.has(table.id)) ||
      (!!canvasSearch && !qname(table).toLowerCase().includes(canvasSearch)), ...callbacks.get(table.id)! },
    selected: selectedSet.has(table.id),
  })), [schema, positions, dimensions, working.layout, collapsed, highlight, selected, connected, canvasSearch, callbacks, selectedSet])
  const edges = useMemo<Relation[]>(() => schema.tables.flatMap(table => {
    const groups = new Map<string, string[]>()
    for (const key of table.constraints) if (key.kind === 'foreign' && key.target) groups.set(key.target, [...groups.get(key.target) || [], key.id])
    return table.constraints.flatMap(key => {
      if (key.kind !== 'foreign' || !key.target) return []
      const target = byId.get(key.target)
      if (!target) return []
      const sourceCols = key.columns.map(id => table.columns.find(col => col.id === id)?.name).join(', ')
      const targetCols = key.target_columns.map(id => target.columns.find(col => col.id === id)?.name).join(', ')
      const isUnique = table.constraints.some(other => ['primary', 'unique'].includes(other.kind) && other.columns.every(id => key.columns.includes(id))) ||
        table.indexes.some(index => index.unique && index.columns.every(col => key.columns.includes(col.column)))
      const optional = table.columns.some(col => col.nullable && key.columns.includes(col.id))
      const peers = groups.get(target.id)!
      const offset = (peers.indexOf(key.id) - (peers.length - 1) / 2) * 34
      const active = edge === key.id || selectedSet.has(table.id) || selectedSet.has(target.id)
      return [{ id: key.id, source: table.id, target: target.id, selected: edge === key.id, type: 'relation',
        markerEnd: { type: MarkerType.ArrowClosed, color: active ? 'var(--accent)' : 'var(--line-edge)', width: 15, height: 15 },
        style: { stroke: active ? 'var(--accent)' : 'var(--line-edge)', strokeWidth: active ? 1.8 : 1.35,
          opacity: highlight && selected.length && !connected.has(table.id) ? .25 : 1 },
        data: { offset, self: table.id === target.id,
          title: qname(table) + ' (' + sourceCols + ') → ' + qname(target) + ' (' + targetCols + ') · ' + key.name,
          local: isUnique ? '0..1' : '0..*', remote: optional ? '0..1' : '1' } }]
    })
  }), [schema, byId, edge, selectedSet, selected.length, highlight, connected])

  const positionChanges = useCallback((changes: NodeChange<TableNode>[]) => {
    const moved = changes.flatMap(change => change.type === 'position' && change.position ? [[change.id, change.position] as const] : [])
    if (moved.length) setPositions(current => ({ ...current, ...Object.fromEntries(moved) }))
    const resized = changes.flatMap(change => change.type === 'dimensions' && change.dimensions ? [[change.id, change.dimensions] as const] : [])
    if (resized.length) setDimensions(current => {
      const updated = resized.filter(([id, size]) => current[id]?.width !== size.width || current[id]?.height !== size.height)
      return updated.length ? { ...current, ...Object.fromEntries(updated) } : current
    })
    const selection = changes.filter(change => change.type === 'select')
    if (selection.length) {
      const current = new Set(store.getState().selected)
      for (const change of selection) { if (change.selected) current.add(change.id); else current.delete(change.id) }
      store.getState().select([...current])
      if (current.size) setInspector(true)
    }
  }, [store])
  const connect = useCallback((connection: Connection) => {
    setRequestedLink([connection.source, connection.target]); setInspector(true)
  }, [])
  const fit = () => { void flow.fitView({ padding: .18, maxZoom: 1.05, duration: 180 }) }
  const saveLabel = saving ? 'Saving…' : conflict ? 'Revision conflict' : error ? 'Save failed' : dirty ? 'Unsaved changes' : 'All changes saved'
  return <main className="designer">
    <div className="editor-top">
      <div className="editor-title"><span className="eyebrow">SCHEMA DESIGNER</span><h1>{project.name}</h1></div>
      <div className="editor-actions">
        <span role="status" className={'save-state ' + (error ? 'state-error' : dirty ? 'state-dirty' : '')}>
          {dirty || saving || error ? <CircleDot size={14}/> : <CircleCheck size={14}/>} {saveLabel}</span>
        <div className="button-group"><button className="icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => store.getState().undo()}><Undo2 size={17}/></button>
          <button className="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => store.getState().redo()}><Redo2 size={17}/></button></div>
        <Link className="button" to={base + '/import'}><ArrowUpFromLine size={15}/> Import</Link>
        <Link className="button" to={base + '/documentation?format=sql'}><ArrowDownToLine size={15}/> Export</Link>
        <Link className="button version-action" to={base + '/versions?new=1'}><GitBranch size={15}/> Version</Link>
        <button className="primary" onClick={() => void save().catch(() => undefined)} disabled={saving || conflict}><CloudUpload size={17}/> Save</button>
      </div>
    </div>
    {error != null && <div className="editor-error"><ErrorBox error={error}/>{conflict && <div className="actions">
      <button onClick={() => download('schemaflow-draft.json', JSON.stringify(working, null, 2))}>Download draft</button>
      <button onClick={() => setConfirm({ title: 'Reload saved schema?', body: 'Reloading replaces the unsaved draft with the latest saved revision.',
        label: 'Reload saved schema', run: reload })}>Reload saved schema</button>
    </div>}</div>}
    <div className={'editor-grid ' + (!explorer ? 'hide-explorer ' : '') + (!inspector ? 'hide-inspector' : '')}>
      {explorer && <aside className="explorer"><div className="pane-heading"><strong>Schema explorer</strong>
        <button className="icon" title="Hide explorer" aria-label="Hide explorer" onClick={() => setExplorer(false)}><PanelLeft size={16}/></button></div>
        <div className="explorer-tools"><label className="search-field"><Search size={15}/><input aria-label="Find tables" ref={searchRef} placeholder="Find a table…" value={search} onChange={event => setSearch(event.target.value)}/></label>
          <button className="explorer-add" onClick={() => setNewTable(true)}><Plus size={16}/> Add table</button>
        </div>
        <div className="explorer-scroll">{schema.namespaces.map(namespace => <details key={namespace} open>
          <summary><DatabaseIcon/> <span>{namespace}</span><small>{schema.tables.filter(table => table.namespace === namespace).length}</small></summary>
          {schema.tables.filter(table => table.namespace === namespace && qname(table).toLowerCase().includes(search.toLowerCase())).map(table =>
            <button className={'explorer-item ' + (selectedSet.has(table.id) ? 'active' : '')} key={table.id} onClick={() => {
              select(table.id); void flow.fitView({ nodes: [{ id: table.id }], maxZoom: 1, padding: .45 })
            }}><Table2 size={14}/><span>{table.name}</span><small>{table.columns.length}</small></button>)}
        </details>)}</div>
        <div className="explorer-foot"><Braces size={14}/> PostgreSQL schema</div>
      </aside>}
      <section className="canvas" aria-label="Schema diagram">
        <ReactFlow<TableNode, Relation> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={positionChanges} onConnect={connect} onPaneClick={() => store.getState().select([])}
          onNodeClick={(event, node) => { if (!event.shiftKey && !event.metaKey && !event.ctrlKey) select(node.id) }}
          onEdgeClick={(_, item) => { store.getState().selectEdge(item.id); setInspector(true) }}
          onNodeDragStop={(_, node, all) => {
            const moved = all.length ? all : [node]
            store.getState().change(draft => { for (const item of moved) draft.layout[item.id] = item.position })
            setPositions({})
          }}
          deleteKeyCode={null} selectionKeyCode="Shift" multiSelectionKeyCode={['Shift', 'Meta', 'Control']} minZoom={.14}
          maxZoom={2} fitView fitViewOptions={{ padding: .18, maxZoom: 1.05 }} snapToGrid={snap} snapGrid={[16, 16]} onlyRenderVisibleElements
          proOptions={{ hideAttribution: true }}>
          {grid && <Background variant={BackgroundVariant.Dots} gap={19} size={1.2} color="var(--dots)"/>}
          <Controls showInteractive={false} position="bottom-left"/>
          {mini && !!nodes.length && <MiniMap position="bottom-right" style={{ width: 134, height: 89 }}
            nodeColor={node => node.selected ? 'var(--accent)' : 'var(--mini-node)'} maskColor="var(--mini-mask)" pannable zoomable/>}
        </ReactFlow>
        <div className="canvas-tools" aria-label="Canvas controls">
          {!explorer && <button className="icon" aria-label="Show explorer" title="Show explorer" onClick={() => setExplorer(true)}><PanelLeft size={16}/></button>}
          {!inspector && <button className="icon" aria-label="Show inspector" title="Show inspector" onClick={() => setInspector(true)}><PanelRight size={16}/></button>}
          <button className="icon" aria-label="Fit diagram" title="Fit diagram" onClick={fit}><Maximize2 size={16}/></button>
          <button className="icon" aria-label="Auto layout" title="Auto layout" onClick={() => {
            store.getState().change(draft => { draft.layout = layoutTables(draft.schema) }); setTimeout(fit, 70)
          }}><Workflow size={16}/></button>
          <button className={'icon ' + (grid ? 'pressed' : '')} aria-pressed={grid} aria-label="Toggle grid" title="Toggle grid" onClick={() => setGrid(!grid)}><Grid2X2 size={15}/></button>
          <button className={'icon ' + (snap ? 'pressed' : '')} aria-pressed={snap} aria-label="Snap to grid" title="Snap to grid" onClick={() => setSnap(!snap)}><Crosshair size={16}/></button>
          <button className={'icon ' + (mini ? 'pressed' : '')} aria-pressed={mini} aria-label="Toggle minimap" title="Toggle minimap" onClick={() => setMini(!mini)}><Expand size={15}/></button>
          <button className={'icon ' + (highlight ? 'pressed' : '')} aria-pressed={highlight} aria-label="Highlight connected tables" title="Highlight connected tables" onClick={() => setHighlight(!highlight)}><Link2 size={16}/></button>
        </div>
        {!nodes.length && <div className="canvas-empty"><div className="canvas-empty-icon"><Workflow size={30}/></div>
          <h2>Design your schema</h2><p>Add a table or import PostgreSQL DDL to get started.</p>
          <div className="actions"><button className="primary" onClick={() => setNewTable(true)}><Plus size={17}/> Add table</button>
            <Link className="button" to={base + '/import'}>Import SQL</Link></div></div>}
      </section>
      {inspector && <aside className="inspector"><div className="pane-heading"><strong>Properties</strong>
        <button className="icon" title="Hide inspector" aria-label="Hide inspector" onClick={() => setInspector(false)}><PanelRight size={16}/></button></div>
        <Inspector confirm={setConfirm} requestedLink={requestedLink} clearRequest={() => setRequestedLink(null)}/>
      </aside>}
    </div>
    {issueExpanded && <div className="editor-issues"><div className="minor-head"><h3>Schema checks</h3><Link to={base + '/health'}>Open schema health</Link></div>
      <ErrorBox error={health.error}/>{health.data?.issues.length ? health.data.issues.slice(0, 12).map((issue, i) =>
        <button key={i} onClick={() => { if (issue.table_id) select(issue.table_id, issue.column_id) }}>
          <span className={'pill ' + issue.severity}>{issue.severity}</span> {issue.description}</button>) : <Empty title="No issues found"/>}</div>}
    <footer className="editor-status"><span><Table2 size={14}/> {nodes.length} {nodes.length === 1 ? 'table' : 'tables'}</span>
      <span><GitBranch size={14}/> {edges.length} {edges.length === 1 ? 'relationship' : 'relationships'}</span>
      <div className="status-spacer"/><span className="mobile-hint">Use the explorer to inspect tables.</span><ZoomLabel/>
      <button className="quiet" onClick={() => setIssueExpanded(!issueExpanded)} aria-expanded={issueExpanded}><Activity size={15}/>
        {health.data ? health.data.errors + ' errors · ' + health.data.warnings + ' warnings' : 'Schema checks'}</button></footer>
    {newTable && <TableDialog close={() => { setNewTable(false); setTimeout(fit, 100) }}/>}
    {confirm && <Confirm data={confirm} close={() => setConfirm(undefined)}/>}
  </main>
}

function DatabaseIcon() { return <Braces size={15}/> }

function ZoomLabel() {
  const percent = useFlowStore(state => Math.round(state.transform[2] * 100))
  return <span>{percent}%</span>
}

