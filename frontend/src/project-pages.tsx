import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowDownToLine, ArrowRight, Database, GitBranch, HeartPulse, Table2, Workflow } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, download } from './api'
import { newId, qname, type Health, type Project, type ProjectPreferences } from './model'
import { uniqueName } from './editor-state'
import { useEditor, useProject } from './project-context'
import { Confirm, Empty, ErrorBox, PageHead, type ConfirmData } from './ui'

export function ProjectOverview() {
  const { base, project } = useProject()
  const schema = useEditor(state => state.working.schema)
  return <main className="page"><PageHead title={project.name} description={project.description || 'PostgreSQL database design project.'}>
    <Link className="button primary" to={base + '/designer'}><Workflow size={17}/> Open designer</Link>
  </PageHead>
    <div className="metrics overview-metrics">
      <div className="metric"><div><Table2 size={16}/> Tables</div><strong>{schema.tables.length}</strong></div>
      <div className="metric"><div><Database size={16}/> Namespaces</div><strong>{schema.namespaces.length}</strong></div>
      <div className="metric"><div><GitBranch size={16}/> Relationships</div><strong>{schema.tables.reduce((total, table) =>
        total + table.constraints.filter(key => key.kind === 'foreign').length, 0)}</strong></div>
    </div>
    <section className="panel"><div className="section-head"><h2>Tables</h2><Link to={base + '/designer'}>Open designer <ArrowRight size={15}/></Link></div>
      {schema.tables.length ? schema.tables.map(table => <Link className="project-row overview-row" key={table.id} to={base + '/designer?table=' + table.id}>
        <span className="object-icon"><Table2 size={17}/></span><span className="project-title"><strong>{table.name}</strong><small>{table.namespace}</small></span>
        <span>{table.columns.length} columns</span><ArrowRight size={16}/>
      </Link>) : <Empty title="This schema is empty"><Link to={base + '/designer'}>Add tables in the designer</Link> or <Link to={base + '/import'}>import SQL</Link>.</Empty>}
    </section>
  </main>
}

export function ProjectSettings() {
  const { project, updateMeta, base, store } = useProject()
  const [error, setError] = useState<unknown>()
  const [confirm, setConfirm] = useState<ConfirmData>()
  const [message, setMessage] = useState('')
  const client = useQueryClient()
  const navigate = useNavigate()
  const [prefs, setPrefs] = useState(project.preferences)
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['projects'] })
    void client.invalidateQueries({ queryKey: ['dashboard'] })
  }
  const fields: [keyof ProjectPreferences, string][] = [
    ['autosave', 'Autosave working schema'], ['grid', 'Show grid by default'], ['snap', 'Snap to grid by default'], ['minimap', 'Show minimap by default'],
  ]
  return <main className="page narrow"><PageHead title="Project settings" description="Update project details and designer defaults."/>
    <ErrorBox error={error}/>{message && <div className="notice success" role="status">{message}</div>}
    <form className="panel padded stack" onSubmit={async event => {
      event.preventDefault(); setError(undefined); setMessage('')
      const data = new FormData(event.currentTarget)
      try {
        updateMeta(await api<Project>(base, 'PUT', { ...Object.fromEntries(data), preferences: prefs }))
        setMessage('Project settings saved')
      } catch (problem) { setError(problem) }
    }}>
      <h2>General</h2><label>Project name<input name="name" defaultValue={project.name} maxLength={120} required/></label>
      <label>Description<textarea name="description" defaultValue={project.description} maxLength={4000} rows={3}/></label>
      {fields.map(([key, label]) => <label className="check" key={key}><input type="checkbox" checked={prefs[key]} onChange={event =>
        setPrefs({ ...prefs, [key]: event.target.checked })}/>{label}</label>)}
      <div><button className="primary">Save settings</button></div>
    </form>
    <section className="panel padded stack"><h2>Project data</h2><div className="actions">
      <button onClick={async () => { try {
        const data = await api<unknown>(base + '/backup')
        download('schemaflow-project.json', JSON.stringify(data, null, 2), 'application/json')
      } catch (problem) { setError(problem) } }}><ArrowDownToLine size={16}/> Download backup</button>
      <button onClick={async () => { try {
        const copy = await api<Project>(base + '/duplicate', 'POST'); refresh(); navigate('/projects/' + copy.id)
      } catch (problem) { setError(problem) } }}>Duplicate project</button>
      <button className="danger-button" onClick={() => setConfirm({
        title: 'Delete project?', body: 'Permanently delete ' + project.name + ', its working schema, and all saved versions.',
        label: 'Delete project', run: async () => {
          await api(base, 'DELETE')
          const state = store.getState(); state.saved(state.working, state.revision)
          refresh(); navigate('/projects')
        },
      })}>Delete project</button></div>
    </section>
    {confirm && <Confirm data={confirm} close={() => setConfirm(undefined)}/>}
  </main>
}

export function HealthPage() {
  const { base, store } = useProject()
  const schema = useEditor(state => state.working.schema)
  const [severity, setSeverity] = useState('all')
  const health = useQuery({ queryKey: ['diagnostics', base, schema], queryFn: () => api<Health>(base + '/health', 'POST', { schema }) })
  const data = health.data
  const names = new Map(schema.tables.map(table => [table.id, qname(table)]))
  return <main className="page"><PageHead title="Schema health" description="Review structural errors, warnings, and suggestions in your working schema."/>
    <ErrorBox error={health.error}/>{data && <>
      <div className="metrics">{([['Tables', data.tables], ['Columns', data.columns], ['Relationships', data.relationships], ['Constraints', data.constraints],
        ['Indexes', data.indexes], ['Errors', data.errors], ['Warnings', data.warnings], ['Missing primary keys', data.missing_primary_keys],
        ['Potential missing FK indexes', data.missing_fk_indexes]] as const).map(([label, count]) =>
        <div className="metric compact-metric" key={label}><div><Activity size={15}/>{label}</div><strong>{count}</strong></div>)}</div>
      <div className="dashboard-grid"><section className="panel">
        <div className="section-head"><h2>Validation results</h2><select aria-label="Filter severity" value={severity} onChange={event => setSeverity(event.target.value)}>
          <option value="all">All severities</option><option value="error">Errors</option><option value="warning">Warnings</option><option value="suggestion">Suggestions</option>
        </select></div>
        {data.issues.filter(item => severity === 'all' || item.severity === severity).map((item, i) =>
          <article className="issue-row" key={i}><div className="actions"><span className={'pill ' + item.severity}>{item.severity}</span>
            <code>{item.code}</code></div><h3>{item.description}</h3><p>{item.explanation} {item.resolution}</p>
            <div className="actions">
              {item.table_id && <Link to={base + '/designer?table=' + item.table_id + (item.column_id ? '&column=' + item.column_id : '')}>
                {names.get(item.table_id) || 'Open in designer'} <ArrowRight size={14}/></Link>}
              {item.code === 'unindexed-foreign' && <button onClick={() => store.getState().change(draft => {
                const table = draft.schema.tables.find(part => part.id === item.table_id)
                const key = table?.constraints.find(part => part.kind === 'foreign' && item.element_id === part.id)
                if (!table || !key || table.indexes.some(index => key.columns.every((column, i) => index.columns[i]?.column === column))) return
                const used = draft.schema.tables.filter(part => part.namespace === table.namespace)
                  .flatMap(part => [part.name, ...part.indexes.map(index => index.name), ...part.constraints.map(constraint => constraint.name)])
                table.indexes.push({ id: newId(), name: uniqueName(key.name.slice(0, 52) + '_idx', used), unique: false,
                  columns: key.columns.map(column => ({ column, order: 'ASC' })) })
              })}>Add supporting index</button>}
            </div></article>)}
        {!data.issues.some(item => severity === 'all' || item.severity === severity) && <Empty title="No matching issues"/>}
      </section><section className="panel"><div className="section-head"><h2>Table connectivity</h2><HeartPulse size={16}/></div>
        {data.connectivity.length ? data.connectivity.map(item => <Link className="connectivity" key={item.id} to={base + '/designer?table=' + item.id}>
          <span>{item.name}</span><span>{item.count ? item.count + ' linked' : 'Unconnected'}</span></Link>) : <Empty title="No tables"/>}
      </section></div>
    </>}
  </main>
}

