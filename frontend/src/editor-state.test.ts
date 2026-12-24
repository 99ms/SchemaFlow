import { describe, expect, it } from 'vitest'
import { createEditor, dependencies, duplicateTables, editCheck, newColumn, newKey, removeElements, uniqueName } from './editor-state'
import type { Table, Working } from './model'

function fixture(): Working {
  const id = { ...newColumn([]), id: 'a1', name: 'id', nullable: false }
  const root: Table = { id: 'a', name: 'parent', namespace: 'public', description: '',
    columns: [id], constraints: [{ ...newKey('primary', 'parent_pk'), columns: [id.id] }], indexes: [] }
  const child: Table = { ...root, id: 'b', name: 'child', columns: [{ ...id, id: 'b1', name: 'parent_id' }],
    constraints: [{ ...newKey('foreign', 'child_parent_fk'), columns: ['b1'], target: 'a', target_columns: ['a1'] }] }
  return { schema: { format_version: 1, dialect: 'postgresql', namespaces: ['public'], tables: [root, child] }, layout: {} }
}

describe('working schema transactions', () => {
  it('lists dependencies and restores columns, relationships and constraints through undo and redo', () => {
    const initial = fixture()
    const store = createEditor(initial, 1)
    expect(dependencies(initial.schema, ['a'], 'a1')).toEqual(['public.parent · parent_pk', 'public.child · child_parent_fk'])
    store.getState().change(draft => removeElements(draft, ['a'], 'a1'))
    expect(store.getState().working.schema.tables[1].constraints).toHaveLength(0)
    store.getState().undo()
    expect(store.getState().working).toEqual(initial)
    store.getState().redo()
    expect(store.getState().working.schema.tables[0].columns).toHaveLength(0)
  })

  it('reconnects copied tables internally without leaving dangling foreign keys', () => {
    const draft = fixture()
    const copied = duplicateTables(draft, draft.schema.tables.slice(), {})
    const [parent, child] = draft.schema.tables.slice(-2)
    expect(copied).toEqual([parent.id, child.id])
    expect(child.constraints[0].target).toBe(parent.id)
    expect(child.constraints[0].target_columns).toEqual([parent.columns[0].id])
    duplicateTables(draft, [child], {})
    expect(draft.schema.tables.at(-1)?.constraints).toHaveLength(0)
  })

  it('retains edits made while an earlier revision is saving', () => {
    const store = createEditor(fixture(), 1)
    store.getState().change(draft => { draft.schema.tables[0].name = 'first' })
    const submitted = store.getState().working
    store.getState().change(draft => { draft.schema.tables[0].name = 'second' })
    store.getState().saved(submitted, 2)
    expect(store.getState().working.schema.tables[0].name).toBe('second')
    expect(store.getState().persisted.schema.tables[0].name).toBe('first')
    expect(store.getState().revision).toBe(2)
  })

  it('renames CHECK references while preserving literals and keeps generated names within PostgreSQL byte limits', () => {
    expect(editCheck(`"amount" > 0 AND name <> 'amount'`, 'amount', 'price')).toEqual({
      references: true, result: `"price" > 0 AND name <> 'amount'`,
    })
    const name = uniqueName('貨'.repeat(30), [])
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(63)
    expect(uniqueName('貨'.repeat(30), [name])).not.toBe(name)
  })
})

