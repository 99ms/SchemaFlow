import { useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Copy, GitBranch, KeyRound, Plus, Table2, Trash2 } from 'lucide-react'
import { dependencies, duplicateTables, editCheck, newColumn, newKey, removeElements, removeKey, uniqueName } from './editor-state'
import { actions, newId, qname, typeLabel, types, type Action, type Column, type Constraint, type Index, type Table, type Working } from './model'
import { useEditor, useProject } from './project-context'
import { Dialog, Empty, ErrorBox, type ConfirmData } from './ui'

export function DeleteList({ title, impacts }: { title: string; impacts: string[] }) {
  return <><p>{title}</p>{impacts.length > 0 && <><p>The following constraints or indexes will also be removed or reviewed:</p>
    <ul>{impacts.map((item, i) => <li key={item + i}>{item}</li>)}</ul></>}</>
}

export function Inspector({ confirm, requestedLink, clearRequest }: {
  confirm: (data: ConfirmData) => void; requestedLink: [string, string] | null; clearRequest: () => void
}) {
  const { store } = useProject()
  const schema = useEditor(state => state.working.schema)
  const selected = useEditor(state => state.selected)
  const edge = useEditor(state => state.edge)
  const columnId = useEditor(state => state.column)
  const [dialog, setDialog] = useState<'column' | 'constraint' | 'index' | 'table' | null>(null)
  const [keyId, setKeyId] = useState<string>()
  const [indexId, setIndexId] = useState<string>()
  const [kind, setKind] = useState<Constraint['kind']>('foreign')
  const foundEdge = edge && schema.tables.find(item => item.constraints.some(key => key.id === edge))
  const table = foundEdge || schema.tables.find(part => part.id === selected[0])
  const currentEdge = table?.constraints.find(key => key.id === edge)
  const column = table?.columns.find(col => col.id === columnId)

  function updateTable(edit: (table: Table, draft: Working) => void) {
    if (table) store.getState().change(draft => edit(draft.schema.tables.find(part => part.id === table.id)!, draft))
  }
  function confirmDeleteKey(key: Constraint) {
    if (!table) return
    const dependents = schema.tables.flatMap(source => source.constraints.filter(part =>
      ['primary', 'unique'].includes(key.kind) && part.target === table.id &&
      part.target_columns.length === key.columns.length && part.target_columns.every(col => key.columns.includes(col)))
      .map(part => qname(source) + ' · ' + part.name))
    confirm({ title: 'Delete constraint?', body: <DeleteList title={key.name} impacts={dependents}/>, label: 'Delete constraint',
      run: () => store.getState().change(draft => removeKey(draft, table.id, key.id)) })
  }
  function confirmDeleteIndex(index: Index) {
    if (!table) return
    const columns = index.columns.map(part => part.column)
    const alternate = table.constraints.some(key => ['primary', 'unique'].includes(key.kind) && sameSet(columns, key.columns)) ||
      table.indexes.some(item => item.id !== index.id && item.unique && sameSet(columns, item.columns.map(part => part.column)))
    const dependencies = index.unique && !alternate ? schema.tables.flatMap(source => source.constraints
      .filter(part => part.target === table.id && sameSet(columns, part.target_columns)).map(part => ({ source, part }))) : []
    confirm({ title: 'Delete index?', label: 'Delete index',
      body: <DeleteList title={index.name} impacts={dependencies.map(({ source, part }) => qname(source) + ' · ' + part.name)}/>,
      run: () => updateTable((target, draft) => {
        target.indexes = target.indexes.filter(item => item.id !== index.id)
        for (const source of draft.schema.tables) source.constraints = source.constraints.filter(part => !dependencies.some(item => item.part.id === part.id))
      }) })
  }
  function addColumn() {
    if (!table) return
    const col = newColumn(table.columns.map(part => part.name))
    updateTable(next => next.columns.push(col))
    store.getState().select([table.id], col.id); setDialog('column')
  }
  const requestedTable = requestedLink && schema.tables.find(item => item.id === requestedLink[0])
  const requestedTarget = requestedLink && schema.tables.find(item => item.id === requestedLink[1])
  return <>
    <div className="inspector-content">{table ? <>
      <div className="inspector-title"><span className="object-icon">{currentEdge ? <GitBranch size={18}/> : <Table2 size={18}/>}</span>
        <div><strong>{currentEdge?.name || table.name}</strong><small>{currentEdge ? 'Foreign key' : table.namespace}</small></div>
      </div>
      {currentEdge ? <div className="stack inspector-section">
        <Field label="Source table" value={qname(table)}/>
        <Field label="Source columns" value={currentEdge.columns.map(id => table.columns.find(col => col.id === id)?.name || id).join(', ')}/>
        <Field label="Target table" value={qname(schema.tables.find(part => part.id === currentEdge.target) || table)}/>
        <div className="actions"><button onClick={() => { setKeyId(currentEdge.id); setDialog('constraint') }}>Edit relationship</button>
          <button className="icon" aria-label="Delete relationship" title="Delete relationship" onClick={() => confirmDeleteKey(currentEdge)}><Trash2 size={15}/></button></div>
      </div> : <>
        <div className="inspector-section stack">
          <div className="minor-head"><h3>Table properties</h3><button onClick={() => setDialog('table')}>Edit</button></div>
          <Field label="Name" value={table.name}/><Field label="Namespace" value={table.namespace}/>
          {table.description && <Field label="Description" value={table.description}/>}
        </div>
        <div className="inspector-section">
          <div className="minor-head"><h3>Columns <small>{table.columns.length}</small></h3><button className="icon" aria-label="Add column" title="Add column" onClick={addColumn}><Plus size={16}/></button></div>
          <div className="inspector-list">{table.columns.map((col, i) => <div className={'inspector-item ' + (column?.id === col.id ? 'chosen' : '')} key={col.id}>
            <button className="item-label" onClick={() => { store.getState().select([table.id], col.id); setDialog('column') }}><strong>{col.name}</strong><small>{typeLabel(col)}</small></button>
            <button className="icon" disabled={i === 0} title="Move column up" aria-label={'Move ' + col.name + ' up'} onClick={() => updateTable(next => {
              [next.columns[i], next.columns[i - 1]] = [next.columns[i - 1], next.columns[i]]
            })}><ArrowUp size={13}/></button>
            <button className="icon" disabled={i === table.columns.length - 1} title="Move column down" aria-label={'Move ' + col.name + ' down'} onClick={() => updateTable(next => {
              [next.columns[i], next.columns[i + 1]] = [next.columns[i + 1], next.columns[i]]
            })}><ArrowDown size={13}/></button>
            <button className="icon" title="Delete column" aria-label={'Delete column ' + col.name} onClick={() => confirm({
              title: 'Delete column ' + col.name + '?', label: 'Delete column',
              body: <DeleteList title={'Remove ' + qname(table) + '.' + col.name + ' from the working schema.'} impacts={dependencies(schema, [table.id], col.id)}/>,
              run: () => store.getState().change(draft => removeElements(draft, [table.id], col.id)),
            })}><Trash2 size={13}/></button>
          </div>)}</div>
          {!table.columns.length && <p className="muted">Add a column to define this table.</p>}
        </div>
        <div className="inspector-section">
          <div className="minor-head"><h3>Constraints <small>{table.constraints.length}</small></h3><button className="icon" aria-label="Add constraint" title="Add constraint"
            onClick={() => { setKind('unique'); setKeyId(undefined); setDialog('constraint') }}><Plus size={16}/></button></div>
          <div className="inspector-list">{table.constraints.map(key => <div className="inspector-item" key={key.id}>
            <button className="item-label" onClick={() => { setKeyId(key.id); setDialog('constraint') }}><KeyRound size={13}/><span>{key.name}<small>{key.kind}</small></span></button>
            <button className="icon" title="Delete constraint" aria-label={'Delete constraint ' + key.name} onClick={() => confirmDeleteKey(key)}><Trash2 size={13}/></button>
          </div>)}</div>
          <button className="quiet full-width" onClick={() => { setKind('foreign'); setKeyId(undefined); setDialog('constraint') }}><GitBranch size={15}/> Add relationship</button>
        </div>
        <div className="inspector-section">
          <div className="minor-head"><h3>Indexes <small>{table.indexes.length}</small></h3><button className="icon" aria-label="Add index" title="Add index"
            onClick={() => { setIndexId(undefined); setDialog('index') }}><Plus size={16}/></button></div>
          <div className="inspector-list">{table.indexes.map(index => <div className="inspector-item" key={index.id}>
            <button className="item-label" onClick={() => { setIndexId(index.id); setDialog('index') }}>{index.name}</button>
            <button className="icon" aria-label={'Delete index ' + index.name} title="Delete index" onClick={() => confirmDeleteIndex(index)}><Trash2 size={13}/></button>
          </div>)}</div>
        </div>
        <div className="inspector-section actions"><button onClick={() => store.getState().change(draft => {
          const ids = duplicateTables(draft, [table], draft.layout); store.getState().select(ids)
        })}><Copy size={14}/> Duplicate</button>
          <button className="icon" title="Delete table" aria-label="Delete table" onClick={() => confirm({
            title: 'Delete table ' + table.name + '?', label: 'Delete table',
            body: <DeleteList title={'Remove ' + qname(table) + ' from the working schema.'} impacts={dependencies(schema, [table.id])}/>,
            run: () => { store.getState().change(draft => removeElements(draft, [table.id])); store.getState().select([]) },
          })}><Trash2 size={16}/></button></div>
      </>}
    </> : <Empty title="Select a table">Choose a table or relationship to inspect its properties.</Empty>}</div>
    {dialog === 'table' && table && <TableDialog table={table} close={() => setDialog(null)}/>}
    {dialog === 'column' && column && table && <ColumnDialog table={table} column={column} close={() => setDialog(null)}/>}
    {dialog === 'constraint' && table && <ConstraintDialog table={table} kind={kind} item={table.constraints.find(key => key.id === keyId)}
      close={() => setDialog(null)}/>}
    {dialog === 'index' && table && <IndexDialog table={table} item={table.indexes.find(index => index.id === indexId)} close={() => setDialog(null)}/>}
    {requestedTable && requestedTarget && <ConstraintDialog table={requestedTable} kind="foreign" targetId={requestedTarget.id} close={clearRequest}/>}
  </>
}

function Field({ label, value }: { label: string; value: string }) {
  return <div className="value-field"><span>{label}</span><strong>{value}</strong></div>
}

export function TableDialog({ table, close }: { table?: Table; close: () => void }) {
  const { store } = useProject()
  const schema = useEditor(state => state.working.schema)
  const [error, setError] = useState('')
  const suggestedName = uniqueName('new_table', schema.tables.filter(item => item.namespace === 'public').map(item => item.name))
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim(), namespace = String(data.get('namespace')).trim()
    if (schema.tables.some(part => part.id !== table?.id && part.name === name && part.namespace === namespace)) {
      setError('A table with this name already exists in the namespace.'); return
    }
    if (!validName(name) || !validName(namespace)) { setError('Names must be 1 to 63 UTF-8 bytes.'); return }
    const id = table?.id || newId()
    store.getState().change(draft => {
      const props = { name, namespace, description: String(data.get('description')) }
      if (!draft.schema.namespaces.includes(namespace)) draft.schema.namespaces.push(namespace)
      if (table) Object.assign(draft.schema.tables.find(part => part.id === id)!, props)
      else {
        const position = draft.schema.tables.length
        const column = { ...newColumn([]), name: 'id', nullable: false }
        draft.schema.tables.push({ id, ...props, columns: [column],
          constraints: [{ ...newKey('primary', uniqueName(name.slice(0, 53) + '_pkey', draft.schema.tables.flatMap(part =>
            part.namespace === namespace ? [part.name, ...part.constraints.map(key => key.name), ...part.indexes.map(index => index.name)] : []))), columns: [column.id] }],
          indexes: [] })
        draft.layout[id] = { x: position % 3 * 300, y: Math.floor(position / 3) * 240 }
      }
    })
    store.getState().select([id]); close()
  }
  return <Dialog title={table ? 'Edit table' : 'Add table'} close={close}>
    <form className="stack" onSubmit={submit}>
      <label>Table name<input name="name" defaultValue={table?.name || suggestedName} required maxLength={63} autoFocus/></label>
      <label>Namespace<input name="namespace" list="namespaces" defaultValue={table?.namespace || 'public'} required maxLength={63}/></label>
      <datalist id="namespaces">{schema.namespaces.map(item => <option key={item} value={item}/>)}</datalist>
      <label>Description<textarea name="description" defaultValue={table?.description} maxLength={4000} rows={3}/></label>
      <ErrorBox error={error}/><div className="dialog-actions"><button type="button" onClick={close}>Cancel</button>
        <button className="primary">{table ? 'Save table' : 'Create table'}</button></div>
    </form>
  </Dialog>
}

function validName(name: string) { return !!name && new TextEncoder().encode(name).length <= 63 && !name.includes('\0') }
function sameSet(a: string[], b: string[]) { return a.length === b.length && a.every(item => b.includes(item)) }

function ColumnDialog({ table, column, close }: { table: Table; column: Column; close: () => void }) {
  const { store } = useProject()
  const [error, setError] = useState('')
  const primary = table.constraints.find(key => key.kind === 'primary')
  const unique = table.constraints.find(key => key.kind === 'unique' && sameSet(key.columns, [column.id]))
  const [isPrimary, setPrimary] = useState(!!primary?.columns.includes(column.id))
  const [isUnique, setUnique] = useState(!!unique)
  const [kind, setKind] = useState(column.type)
  const [identity, setIdentity] = useState(column.identity || '')
  const [nullable, setNullable] = useState(column.nullable)
  const maximumParams = kind === 'NUMERIC' ? 2 : ['VARCHAR', 'CHAR', 'TIME', 'TIMESTAMP', 'TIMESTAMPTZ'].includes(kind) ? 1 : 0
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim()
    const params = [data.get('parameter-1'), data.get('parameter-2')].filter(value => value !== null && value !== '').map(Number)
    if (!validName(name)) { setError('Column name must be 1 to 63 UTF-8 bytes.'); return }
    if (table.columns.some(col => col.id !== column.id && col.name === name)) { setError('Column names must be unique.'); return }
    if (data.get('parameter-2') && !data.get('parameter-1')) { setError('Enter a precision before entering a scale.'); return }
    const expr = String(data.get('default') || '').trim()
    if (identity && (!['SMALLINT', 'INTEGER', 'BIGINT'].includes(kind) || expr)) { setError('Identity requires an integer type and an empty default.'); return }
    store.getState().change(draft => {
      const target = draft.schema.tables.find(part => part.id === table.id)!
      const col = target.columns.find(item => item.id === column.id)!
      if (name !== col.name) for (const key of target.constraints) {
        if (key.kind === 'check' && key.expression) key.expression = editCheck(key.expression, col.name, name).result
      }
      Object.assign(col, { name, type: kind, parameters: params, description: String(data.get('description')),
        default: expr || null, identity: identity || null, nullable: nullable && !isPrimary && !identity })
      const key = target.constraints.find(item => item.kind === 'primary')
      const names = draft.schema.tables.filter(part => part.namespace === table.namespace).flatMap(part =>
        [part.name, ...part.constraints.map(item => item.name), ...part.indexes.map(item => item.name)])
      if (isPrimary && !key) target.constraints.push({ ...newKey('primary', uniqueName(table.name.slice(0, 53) + '_pkey', names)), columns: [column.id] })
      else if (isPrimary && key && !key.columns.includes(column.id)) key.columns.push(column.id)
      else if (!isPrimary && key?.columns.includes(column.id)) {
        if (key.columns.length === 1) target.constraints = target.constraints.filter(item => item.id !== key.id)
        else key.columns = key.columns.filter(id => id !== column.id)
      }
      if (isUnique && !unique) target.constraints.push({ ...newKey('unique', uniqueName((table.name + '_' + name).slice(0, 52) + '_key', names)), columns: [column.id] })
      if (!isUnique && unique) target.constraints = target.constraints.filter(item => item.id !== unique.id)
    })
    close()
  }
  return <Dialog title={'Edit column · ' + column.name} close={close}><form onSubmit={submit} className="stack">
    <div className="form-grid"><label>Column name<input name="name" defaultValue={column.name} required maxLength={63} autoFocus/></label>
      <label>Data type<select value={kind} onChange={event => setKind(event.target.value)}>
        {!types.includes(column.type) && <option value={column.type}>{column.type} (review)</option>}
        {types.map(type => <option key={type}>{type}</option>)}</select></label></div>
    {!!maximumParams && <div className="form-grid" key={kind}><label>{kind === 'NUMERIC' ? 'Precision' : ['CHAR', 'VARCHAR'].includes(kind) ? 'Length' : 'Fractional precision'}
      <input type="number" name="parameter-1" min={['CHAR', 'VARCHAR', 'NUMERIC'].includes(kind) ? 1 : 0}
        max={kind === 'NUMERIC' ? 1000 : ['CHAR', 'VARCHAR'].includes(kind) ? 10485760 : 6}
        defaultValue={kind === column.type ? column.parameters[0] : undefined}/></label>
      {maximumParams === 2 && <label>Scale<input type="number" name="parameter-2" min={-1000} max={1000} defaultValue={kind === column.type ? column.parameters[1] : undefined}/></label>}</div>}
    <label>Default expression<input name="default" defaultValue={column.default || ''} maxLength={2000} placeholder="CURRENT_TIMESTAMP"/></label>
    <label>Identity generation<select value={identity} onChange={event => setIdentity(event.target.value as typeof identity)}>
      <option value="">None</option><option>ALWAYS</option><option>BY DEFAULT</option>
    </select></label>
    <div className="actions"><label className="check"><input type="checkbox" checked={nullable && !isPrimary && !identity} disabled={isPrimary || !!identity} onChange={event => setNullable(event.target.checked)}/> Nullable</label>
      <label className="check"><input type="checkbox" checked={isPrimary} onChange={event => setPrimary(event.target.checked)}/> Primary key</label>
      <label className="check"><input type="checkbox" checked={isUnique} onChange={event => setUnique(event.target.checked)}/> Unique</label></div>
    <label>Description<textarea name="description" rows={2} maxLength={4000} defaultValue={column.description}/></label>
    <ErrorBox error={error}/><div className="dialog-actions"><button type="button" onClick={close}>Cancel</button><button className="primary">Save column</button></div>
  </form></Dialog>
}

function ConstraintDialog({ table, item, kind: initial, targetId, close }: {
  table: Table; item?: Constraint; kind: Constraint['kind']; targetId?: string; close: () => void
}) {
  const { store } = useProject()
  const schema = useEditor(state => state.working.schema)
  const [kind, setKind] = useState(item?.kind || initial)
  const [target, setTarget] = useState(item?.target || targetId || '')
  const [pairs, setPairs] = useState(item?.columns.length ? item.columns.map((source, i) =>
    ({ source, target: item.target_columns[i] || '' })) : [{ source: '', target: '' }])
  const [error, setError] = useState('')
  const remote = schema.tables.find(part => part.id === target)
  const keyNames = schema.tables.filter(part => part.namespace === table.namespace).flatMap(part => [
    part.name, ...part.indexes.map(index => index.name), ...part.constraints.filter(key => key.id !== item?.id).map(key => key.name),
  ])
  const suggested = uniqueName((table.name + '_' + (kind === 'foreign' ? 'fkey' : kind === 'primary' ? 'pkey' : kind)).slice(0, 58), keyNames)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim()
    const local = pairs.map(pair => pair.source)
    const remoteIds = pairs.map(pair => pair.target)
    if (!validName(name) || table.constraints.some(part => part.id !== item?.id && part.name === name)) {
      setError('Enter a distinct constraint name of up to 63 UTF-8 bytes.'); return
    }
    if (kind === 'primary' && table.constraints.some(part => part.id !== item?.id && part.kind === 'primary')) {
      setError('This table already has a primary key. Edit it to change its columns.'); return
    }
    if (kind !== 'check' && (local.some(id => !id) || new Set(local).size !== local.length)) { setError('Select distinct source columns.'); return }
    if (kind === 'foreign' && (!remote || remoteIds.some(id => !id) || new Set(remoteIds).size !== remoteIds.length)) {
      setError('Select a target and distinct target columns for each pair.'); return
    }
    if (kind === 'foreign' && remote && !remote.constraints.some(part => ['primary', 'unique'].includes(part.kind) && sameSet(part.columns, remoteIds)) &&
      !remote.indexes.some(part => part.unique && sameSet(part.columns.map(value => value.column), remoteIds))) {
      setError('Target columns must match a primary key, unique constraint, or unique index.'); return
    }
    const row = { ...newKey(kind, name), id: item?.id || newId(), columns: kind === 'check' ? [] : local,
      target: kind === 'foreign' ? target : null, target_columns: kind === 'foreign' ? remoteIds : [],
      expression: kind === 'check' ? String(data.get('expression')).trim() : null,
      on_delete: (data.get('delete') || 'NO ACTION') as Action, on_update: (data.get('update') || 'NO ACTION') as Action }
    store.getState().change(draft => {
      const next = draft.schema.tables.find(part => part.id === table.id)!
      const index = next.constraints.findIndex(part => part.id === row.id)
      if (index < 0) next.constraints.push(row)
      else next.constraints[index] = row
      if (kind === 'primary') next.columns.forEach(col => { if (local.includes(col.id)) col.nullable = false })
    })
    if (kind === 'foreign') store.getState().selectEdge(row.id)
    close()
  }
  return <Dialog title={item ? 'Edit constraint' : initial === 'foreign' ? 'Add relationship' : 'Add constraint'} close={close}>
    <form className="stack" onSubmit={submit}>
      <div className="form-grid"><label>Kind<select value={kind} onChange={event => setKind(event.target.value as Constraint['kind'])}>
        <option value="foreign">Foreign key</option><option value="primary">Primary key</option><option value="unique">Unique</option><option value="check">Check</option></select></label>
        <label>Constraint name<input key={kind} name="name" required maxLength={63} defaultValue={item?.name || suggested}/></label></div>
      {kind === 'foreign' && <label>Referenced table<select required value={target} onChange={event => {
        setTarget(event.target.value); setPairs(pairs.map(pair => ({ ...pair, target: '' })))
      }}><option value="">Select table</option>{schema.tables.map(part => <option key={part.id} value={part.id}>{qname(part)}</option>)}</select></label>}
      {kind === 'check' ? <label>CHECK expression<input name="expression" defaultValue={item?.expression || ''} maxLength={2000} required placeholder="quantity > 0"/></label>
        : <div className="stack compact">{pairs.map((pair, i) => <div className="key-row" key={i}>
          <label>{kind === 'foreign' ? 'Source column' : 'Column'} {i + 1}<select required value={pair.source} onChange={event =>
            setPairs(pairs.map((part, j) => j === i ? { ...part, source: event.target.value } : part))}>
            <option value="">Select column</option>{table.columns.map(col => <option key={col.id} value={col.id}>{col.name}</option>)}</select></label>
          {kind === 'foreign' && <label>Target column {i + 1}<select required value={pair.target} onChange={event =>
            setPairs(pairs.map((part, j) => j === i ? { ...part, target: event.target.value } : part))}>
            <option value="">Select column</option>{remote?.columns.map(col => <option key={col.id} value={col.id}>{col.name}</option>)}</select></label>}
          <button type="button" className="icon" disabled={pairs.length === 1} aria-label={'Remove column pair ' + (i + 1)}
            onClick={() => setPairs(pairs.filter((_, j) => j !== i))}><Trash2 size={15}/></button>
        </div>)}<div><button type="button" disabled={pairs.length >= 32} onClick={() => setPairs([...pairs, { source: '', target: '' }])}><Plus size={15}/> Add {kind === 'foreign' ? 'column pair' : 'key column'}</button></div></div>}
      {kind === 'foreign' && <div className="form-grid"><label>ON DELETE<select name="delete" defaultValue={item?.on_delete}>{actions.map(action => <option key={action}>{action}</option>)}</select></label>
        <label>ON UPDATE<select name="update" defaultValue={item?.on_update}>{actions.map(action => <option key={action}>{action}</option>)}</select></label></div>}
      <ErrorBox error={error}/><div className="dialog-actions"><button type="button" onClick={close}>Cancel</button>
        <button className="primary">{kind === 'foreign' ? 'Save relationship' : 'Save constraint'}</button></div>
    </form>
  </Dialog>
}

function IndexDialog({ table, item, close }: { table: Table; item?: Index; close: () => void }) {
  const { store } = useProject()
  const schema = useEditor(state => state.working.schema)
  const [columns, setColumns] = useState<Index['columns']>(item?.columns || [{ column: '', order: 'ASC' }])
  const [error, setError] = useState('')
  const names = schema.tables.filter(part => part.namespace === table.namespace).flatMap(part =>
    [part.name, ...part.constraints.filter(key => ['primary', 'unique'].includes(key.kind)).map(key => key.name),
      ...part.indexes.filter(index => index.id !== item?.id).map(index => index.name)])
  return <Dialog title={item ? 'Edit index' : 'Add index'} close={close}><form className="stack" onSubmit={event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); const name = String(data.get('name')).trim()
    if (!validName(name) || names.includes(name)) { setError('Choose a distinct index name in this namespace.'); return }
    if (columns.some(part => !part.column) || new Set(columns.map(part => part.column)).size !== columns.length) { setError('Select distinct columns.'); return }
    store.getState().change(draft => {
      const next = draft.schema.tables.find(part => part.id === table.id)!
      const index = { id: item?.id || newId(), name, columns, unique: data.get('unique') === 'on' }
      if (item) next.indexes = next.indexes.map(part => part.id === item.id ? index : part)
      else next.indexes.push(index)
    }); close()
  }}>
    <label>Index name<input name="name" required maxLength={63} defaultValue={item?.name || uniqueName(table.name.slice(0, 52) + '_idx', names)}/></label>
    <label className="check"><input type="checkbox" name="unique" defaultChecked={item?.unique}/> Unique index</label>
    {columns.map((part, i) => <div className="key-row" key={i}>
      <label>Indexed column {i + 1}<select value={part.column} required onChange={event => setColumns(columns.map((col, j) =>
        j === i ? { ...col, column: event.target.value } : col))}><option value="">Select column</option>
        {table.columns.map(col => <option key={col.id} value={col.id}>{col.name}</option>)}</select></label>
      <label>Order<select value={part.order} onChange={event => setColumns(columns.map((col, j) =>
        j === i ? { ...col, order: event.target.value as 'ASC' | 'DESC' } : col))}><option>ASC</option><option>DESC</option></select></label>
      <button type="button" className="icon" disabled={columns.length === 1} aria-label={'Remove index column ' + (i + 1)}
        onClick={() => setColumns(columns.filter((_, j) => i !== j))}><Trash2 size={14}/></button>
    </div>)}
    <div><button type="button" disabled={columns.length >= 32} onClick={() => setColumns([...columns, { column: '', order: 'ASC' }])}><Plus size={15}/> Add index column</button></div>
    <ErrorBox error={error}/><div className="dialog-actions"><button type="button" onClick={close}>Cancel</button><button className="primary">Save index</button></div>
  </form></Dialog>
}

