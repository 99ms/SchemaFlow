import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, GitBranch, GitCompare, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from './api'
import { dateLabel, qname, type Change, type Comparison, type Migration, type Plan, type Project, type Schema, type Version, type Working } from './model'
import { useEditor, useProject } from './project-context'
import { Code, Confirm, Dialog, Empty, ErrorBox, PageHead, type ConfirmData } from './ui'

export function VersionsPage() {
  const { base, store, replace, save, saving } = useProject()
  const [params, setParams] = useSearchParams()
  const id = params.get('version')
  const creating = params.get('new') === '1'
  const [confirm, setConfirm] = useState<ConfirmData>()
  const [error, setError] = useState<unknown>()
  const [pending, setPending] = useState(false)
  const client = useQueryClient()
  const list = useQuery({ queryKey: ['versions', base], queryFn: () => api<Version[]>(base + '/versions') })
  const current = useQuery({ queryKey: ['version', base, id], queryFn: () => api<Version & Working>(base + '/versions/' + id), enabled: !!id })
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget)
    setPending(true); setError(undefined)
    try {
      await save()
      if (store.getState().working !== store.getState().persisted) throw new Error('The draft changed while saving. Retry to snapshot the latest edits.')
      const version = await api<Version>(base + '/versions', 'POST', { ...Object.fromEntries(data), revision: store.getState().revision })
      await client.invalidateQueries({ queryKey: ['versions', base] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
      setParams({ version: version.id })
    } catch (problem) { setError(problem) } finally { setPending(false) }
  }
  return <main className="page"><PageHead title="Version history" description="Create and inspect immutable snapshots of your schema and layout.">
    <button className="primary" onClick={() => { setError(undefined); setParams({ new: '1' }) }}><Plus size={16}/> Create version</button>
  </PageHead>
    <ErrorBox error={list.error || current.error}/>
    <div className="two-columns"><section className="panel"><div className="section-head"><h2>Saved versions</h2><GitBranch size={16}/></div>
      {list.data?.length ? list.data.map(version => <button className={'saved-version ' + (id === version.id ? 'active' : '')}
        key={version.id} onClick={() => setParams({ version: version.id })}>
        <span className="object-icon"><GitBranch size={16}/></span><span><strong>v{version.number} · {version.name || 'Untitled version'}</strong>
          <small>{version.description || dateLabel(version.created_at)}</small></span></button>)
        : <Empty title="No saved versions">Create a version to record your current schema.</Empty>}
    </section><section className="panel padded stack"><h2>Snapshot details</h2>
      {current.data ? <><h3>v{current.data.number} · {current.data.name || 'Untitled version'}</h3><p>{current.data.description}</p>
        <div className="summary-line"><span>{dateLabel(current.data.created_at)}</span><span>{current.data.schema.tables.length} tables</span></div>
        <code className="hash">SHA-256 {current.data.content_hash}</code>
        <div className="snapshot-list">{current.data.schema.tables.map(table => <details key={table.id}><summary>{qname(table)} · {table.columns.length} columns</summary>
          <ul>{table.columns.map(col => <li key={col.id}>{col.name} <code>{col.type}</code></li>)}</ul></details>)}</div>
        <div className="actions"><Link className="button" to={base + '/compare?before=' + id}><GitCompare size={15}/> Compare</Link>
          <button disabled={saving} onClick={() => setConfirm({ title: 'Restore this snapshot?', label: 'Restore version', danger: false,
            body: 'Replace the working schema and layout with this snapshot. Unsaved edits will be discarded. Version history remains available.',
            run: async () => { replace(await api<Project>(base + '/versions/' + id + '/restore', 'POST', { revision: store.getState().revision })) } })}>Restore version</button></div>
      </> : <Empty title="Select a version">Open a snapshot to inspect or restore it.</Empty>}
    </section></div>
    {creating && <Dialog title="Create schema version" close={() => setParams({})}>
      <form className="stack" onSubmit={create}><label>Version name<input name="name" maxLength={120} autoFocus placeholder="Inventory rollout"/></label>
        <label>Change description<textarea name="description" rows={4} maxLength={4000} placeholder="What changed in this version?"/></label>
        <p className="muted">Current edits are saved before the snapshot is created.</p><ErrorBox error={error}/>
        <div className="dialog-actions"><button type="button" onClick={() => setParams({})}>Cancel</button><button className="primary" disabled={pending}>{pending ? 'Creating…' : 'Create version'}</button></div>
      </form></Dialog>}
    {confirm && <Confirm data={confirm} close={() => setConfirm(undefined)}/>}
  </main>
}

function readMappings(raw: string | null): Record<string, string> {
  try {
    const value: unknown = JSON.parse(raw || '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).filter(([key, id]) => /^[a-zA-Z0-9_-]{1,64}$/.test(key) &&
        typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)))
    }
  } catch { /* Invalid URL parameters can be cleared by selecting another version. */ }
  return {}
}

export function StructuralPage({ migration = false }: { migration?: boolean }) {
  const { base } = useProject()
  const [params] = useSearchParams()
  const [before, setBefore] = useState(params.get('before') || '')
  const [after, setAfter] = useState(params.get('after') || 'working')
  const [filters, setFilters] = useState({ table: '', change: '', risk: '' })
  const [mappings, setMappings] = useState(() => readMappings(params.get('mappings')))
  const [reverse, setReverse] = useState(false)
  const versions = useQuery({ queryKey: ['versions', base], queryFn: () => api<Version[]>(base + '/versions') })
  const beforeSchema = useQuery({ queryKey: ['version', base, before], queryFn: () => api<Working>(base + '/versions/' + before), enabled: !!before && before !== 'working' })
  const afterSchema = useQuery({ queryKey: ['version', base, after], queryFn: () => api<Working>(base + '/versions/' + after), enabled: !!after && after !== 'working' })
  const mutation = useMutation({ mutationFn: () => api<Comparison | Migration>(base + (migration ? '/migration' : '/compare'), 'POST', { before, after, mappings }) })
  const comparison = mutation.data && 'summary' in mutation.data ? mutation.data : undefined
  const plan = mutation.data && 'forward' in mutation.data ? mutation.data : undefined
  const rows = comparison?.changes || plan?.changes
  const risks = ['Low risk', 'Requires review', 'Potentially destructive', 'Blocked or unsupported']
  const isDirty = useEditor(state => state.working !== state.persisted)
  const saved = useEditor(state => state.persisted.schema)
  const oldSchema = before === 'working' ? saved : beforeSchema.data?.schema
  const newSchema = after === 'working' ? saved : afterSchema.data?.schema
  const findLabel = (schema: Schema | undefined, id: string) => {
    const table = schema?.tables.find(item => item.id === id || item.columns.some(col => col.id === id))
    return table ? qname(table) + (table.id === id ? '' : '.' + table.columns.find(col => col.id === id)?.name) : id
  }
  if (versions.data && !versions.data.length) return <main className="page">
    <PageHead title={migration ? 'Migration generator' : 'Schema comparison'}/>
    <Empty title="A saved schema version is needed"><Link to={base + '/versions?new=1'}>Create a version</Link> to continue.</Empty>
  </main>
  return <main className="page"><PageHead title={migration ? 'Migration generator' : 'Schema comparison'}
    description={migration ? 'Review ordered PostgreSQL changes and download migration SQL.' : 'Inspect structural changes between saved versions and the working schema.'}/>
    <ErrorBox error={versions.error || mutation.error}/>
    <form className="panel padded compare-toolbar" onSubmit={event => { event.preventDefault(); mutation.mutate() }}>
      <label>Before<select value={before} required onChange={event => { setBefore(event.target.value); setMappings({}); mutation.reset() }}>
        <option value="">Select version</option><option value="working">Working schema (saved)</option>
        {versions.data?.map(version => <option key={version.id} value={version.id}>v{version.number} · {version.name || 'Untitled'}</option>)}</select></label>
      <label>After<select value={after} required onChange={event => { setAfter(event.target.value); setMappings({}); mutation.reset() }}>
        <option value="working">Working schema (saved)</option>
        {versions.data?.map(version => <option key={version.id} value={version.id}>v{version.number} · {version.name || 'Untitled'}</option>)}</select></label>
      <button className="primary" disabled={!before || before === after || mutation.isPending}>
        <GitCompare size={16}/> {migration ? 'Generate migration' : 'Compare versions'}</button>
    </form>
    {isDirty && (before === 'working' || after === 'working') && <div className="notice warning">The comparison uses the last saved working schema. Save your draft to include recent edits.</div>}
    {comparison && <div className="summary-line panel padded">{Object.entries(comparison.summary).map(([label, count]) =>
      <span className={'pill ' + label} key={label}>{count} {label}</span>)}<Link className="button" to={base + '/migration?' + new URLSearchParams({
        before, after, ...(Object.keys(mappings).length ? { mappings: JSON.stringify(mappings) } : {}),
      })}>Migration generator <ArrowRight size={15}/></Link></div>}
    {!!comparison?.ambiguous.length && <section className="panel padded stack"><h2>Possible renames</h2>
      <p>Review additions and removals. Choose matches only when they refer to the same database object, then compare again.</p>
      {comparison.ambiguous.flatMap(group => group.before.map(id => <label key={id}>{findLabel(oldSchema, id)}
        <select value={mappings[id] || ''} onChange={event => {
          const next = { ...mappings }; if (event.target.value) next[id] = event.target.value; else delete next[id]; setMappings(next)
        }}><option value="">Treat as removal</option>{group.after.map(target => <option key={target} value={target}>{findLabel(newSchema, target)}</option>)}</select></label>))}
    </section>}
    {!!comparison?.relationships.length && <section className="panel padded stack"><h2>Relationships touching changed tables</h2>
      <div className="table-scroll"><table><thead><tr><th>Foreign key</th><th>Referencing table</th><th>Referenced table</th></tr></thead>
        <tbody>{comparison.relationships.map(item => <tr key={item.id}><td>{item.name}</td><td>{item.source}</td><td>{item.target}</td></tr>)}</tbody>
      </table></div>
    </section>}
    {plan && <MigrationPlan plan={plan} reverse={reverse} setReverse={setReverse}/>}
    {rows && <section className="panel"><div className="section-head"><h2>Structural changes</h2></div>
      <div className="list-toolbar padded"><select aria-label="Filter by table" value={filters.table} onChange={event => setFilters({ ...filters, table: event.target.value })}>
        <option value="">All tables</option>{[...new Set(rows.map(change => change.table).filter(Boolean))].map(table => <option key={table}>{table}</option>)}</select>
        <select aria-label="Filter by change type" value={filters.change} onChange={event => setFilters({ ...filters, change: event.target.value })}>
          <option value="">All changes</option><option>added</option><option>modified</option><option>removed</option></select>
        <select aria-label="Filter by risk" value={filters.risk} onChange={event => setFilters({ ...filters, risk: event.target.value })}>
          <option value="">All risks</option>{risks.map(risk => <option key={risk}>{risk}</option>)}</select></div>
      {rows.filter(change => (!filters.table || change.table === filters.table) && (!filters.change || change.change === filters.change) &&
        (!filters.risk || change.risk === filters.risk)).map((change, i) => <ChangeRow key={i} change={change}/>)}
      {!rows.length && <Empty title="No structural changes">Layout and column reordering are excluded.</Empty>}
    </section>}
  </main>
}
function ChangeRow({ change }: { change: Change }) {
  return <details className="change-row"><summary><span className={'pill ' + change.change}>{change.change}</span>
    <strong>{change.name}</strong><small>{change.kind}{change.table && change.table !== change.name ? ' · ' + change.table : ''}</small>
    <span className={'risk ' + (change.risk === 'Potentially destructive' ? 'high-risk' : '')}>{change.risk}</span></summary>
    <div className="two-columns diff-content"><div><h3>Before</h3><pre>{change.before == null ? '—' : JSON.stringify(change.before, null, 2)}</pre></div>
      <div><h3>After</h3><pre>{change.after == null ? '—' : JSON.stringify(change.after, null, 2)}</pre></div></div>
  </details>
}

function MigrationPlan({ plan, reverse, setReverse }: { plan: Migration; reverse: boolean; setReverse: (value: boolean) => void }) {
  const entry: Plan = reverse ? plan.reverse : plan.forward
  return <>
    <section className="panel padded stack"><div className="minor-head"><h2>Migration plan</h2><div className="button-group">
      <button className={reverse ? '' : 'pressed'} onClick={() => setReverse(false)}>Forward</button><button className={reverse ? 'pressed' : ''} onClick={() => setReverse(true)}>Rollback</button>
    </div></div>
      <div className="notice warning">{plan.rollback}</div>
      <h3>Review checklist</h3><ul className="review-list">{plan.checklist.map(item => <li key={item}>{item}</li>)}</ul>
      {!entry.operations.length && <Empty title="No operations for this direction"/>}
      {entry.operations.map(operation => <details className="operation" key={operation.number}><summary><strong>{operation.number}. {operation.object}</strong>
        <span className={'risk ' + (operation.risk === 'Potentially destructive' ? 'high-risk' : '')}>{operation.risk}</span></summary>
        {operation.review && <p>{operation.review}</p>}
        {!!operation.depends_on.length && <p>After operation {operation.depends_on.join(', ')}</p>}
        {operation.sql && <pre>{operation.sql}</pre>}
        {operation.preflight && <><h4>Suggested preflight query (unexecuted)</h4><pre>{operation.preflight}</pre></>}
      </details>)}
    </section>
    {entry.sql === null ? <div className="notice danger">A complete script is unavailable for this direction. Review the blocked operations.</div>
      : entry.sql && <Code content={entry.sql} filename={reverse ? 'rollback.sql' : 'migration.sql'} sql/>}
  </>
}

