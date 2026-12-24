import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileCode2, Upload } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from './api'
import { WorkspaceHeader } from './app'
import { qname, type ImportPreview, type Project } from './model'
import { useProject } from './project-context'
import { Confirm, Empty, ErrorBox, PageHead, type ConfirmData } from './ui'

export function WorkspaceImport() { return <><WorkspaceHeader page="SQL import"/><ImportPage/></> }
export function ProjectImport() {
  const project = useProject()
  return <ImportPage existing={project}/>
}

function ImportPage({ existing }: { existing?: ReturnType<typeof useProject> }) {
  const [sql, setSql] = useState('')
  const [name, setName] = useState('Imported schema')
  const [preview, setPreview] = useState<ImportPreview>()
  const [ack, setAck] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmData>()
  const [error, setError] = useState<unknown>()
  const [applying, setApplying] = useState(false)
  const navigate = useNavigate()
  const client = useQueryClient()
  const parse = useMutation({ mutationFn: (input: string) => api<ImportPreview>('/import/preview', 'POST', { sql: input }), onSuccess: setPreview })
  async function apply() {
    setApplying(true)
    try {
      const project = await api<Project>('/import/apply', 'POST', { sql, name, acknowledge: ack,
        ...(existing ? { project_id: existing.project.id, revision: existing.store.getState().revision } : {}) })
      existing?.replace(project)
      void client.invalidateQueries({ queryKey: ['dashboard'] }); void client.invalidateQueries({ queryKey: ['projects'] })
      navigate('/projects/' + project.id + '/designer')
    } finally { setApplying(false) }
  }
  const hasUnsupported = !!preview && (preview.unsupported.length > 0 || preview.health.issues.some(issue => issue.code === 'unsupported-type'))
  return <main className="page"><PageHead title="SQL import" description="Preview the structure detected in PostgreSQL DDL before applying it."/>
    <div className="two-columns"><section className="panel padded stack"><h2>Source SQL</h2>
      <label>SQL file<input type="file" accept=".sql,text/plain,application/sql" disabled={parse.isPending || applying}
        onChange={async event => {
          const file = event.currentTarget.files?.[0]; if (!file) return
          setError(undefined); setPreview(undefined); setAck(false)
          if (file.size > 240000) { setError(new Error('SQL files are limited to 240 KB.')); return }
          try { setSql(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())) } catch (problem) { setError(problem) }
        }}/></label>
      <label>PostgreSQL SQL<textarea className="sql-input" placeholder={'CREATE TABLE customers (\n  id BIGINT PRIMARY KEY,\n  email TEXT NOT NULL\n);'}
        value={sql} maxLength={240000} rows={14} disabled={parse.isPending || applying} onChange={event => { setSql(event.target.value); setPreview(undefined); setAck(false); parse.reset() }}/></label>
      <div className="actions"><button className="primary" disabled={!sql.trim() || parse.isPending || applying}
        onClick={() => { setError(undefined); setAck(false); setPreview(undefined); parse.mutate(sql) }}><FileCode2 size={16}/> {parse.isPending ? 'Parsing…' : 'Preview import'}</button></div>
      <ErrorBox error={error || parse.error}/><p className="muted">Imported SQL is parsed as text. Statements are never executed.</p>
    </section>
    <section className="panel padded stack"><h2>Import preview</h2>
      {!preview ? <Empty title="No preview yet">Paste SQL or choose a file, then preview the import.</Empty> : <>
        <div className="summary-line"><span>{preview.health.tables} {preview.health.tables === 1 ? 'table' : 'tables'}</span>
          <span>{preview.health.relationships} {preview.health.relationships === 1 ? 'relationship' : 'relationships'}</span>
          <span>{preview.health.constraints} constraints</span><span>{preview.health.indexes} indexes</span></div>
        <div className="table-scroll"><table><thead><tr><th>Table</th><th>Columns</th><th>Constraints</th><th>Indexes</th></tr></thead>
          <tbody>{preview.schema.tables.map(table => <tr key={table.id}><td>{qname(table)}</td><td>{table.columns.length}</td>
            <td>{table.constraints.length}</td><td>{table.indexes.length}</td></tr>)}</tbody></table></div>
        {preview.errors.map((item, i) => <div className="notice danger" key={i}>Line {item.line} · {item.message}{item.statement && <code>{item.statement}</code>}</div>)}
        {preview.unsupported.map((item, i) => <div className="notice warning" key={i}>Line {item.line} · {item.message}<code>{item.statement}</code></div>)}
        {preview.health.issues.map((item, i) => <div className={'notice ' + (item.severity === 'error' ? 'danger' : 'warning')} key={i}>{item.description}</div>)}
        {!existing && <label>New project name<input value={name} required maxLength={120} onChange={event => setName(event.target.value)}/></label>}
        {hasUnsupported && <label className="check"><input type="checkbox" checked={ack} onChange={event => setAck(event.target.checked)}/>
          I accept the partial import and will review the unsupported items.</label>}
        <div><button className="primary" disabled={applying || !!existing?.saving || !!preview.errors.length || !!preview.health.errors ||
          (hasUnsupported && !ack) || (!existing && !name.trim())} onClick={() => {
          if (existing) setConfirm({ title: 'Replace working schema?', label: 'Replace schema', run: apply,
            body: 'Replace the current tables and diagram layout with the previewed schema. Unsaved edits will be discarded. Saved versions remain available.' })
          else void apply().catch(setError)
        }}><Upload size={16}/> {existing ? 'Replace working schema' : 'Import as new project'}</button></div>
      </>}
    </section></div>
    {confirm && <Confirm data={confirm} close={() => setConfirm(undefined)}/>}
  </main>
}

