import { useQuery } from '@tanstack/react-query'
import { ArrowDownToLine } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from './api'
import { qname, typeLabel, type Working } from './model'
import { useEditor, useProject } from './project-context'
import { Code, ErrorBox, PageHead } from './ui'

const formats = { sql: ['PostgreSQL SQL', 'schema.sql'], markdown: ['Markdown', 'schema.md'], json: ['Canonical JSON', 'schema.json'], mermaid: ['Mermaid ER diagram', 'schema.mmd'] }
type Format = keyof typeof formats
export function DocumentationPage() {
  const { base, project } = useProject()
  const dirty = useEditor(state => state.working !== state.persisted)
  const working = useEditor(state => state.persisted)
  const [params, setParams] = useSearchParams()
  const requested = params.get('format') || ''
  const format: Format = Object.hasOwn(formats, requested) ? requested as Format : 'markdown'
  const output = useQuery({ queryKey: ['export', base, format, working.schema, project.description, project.name],
    queryFn: () => api<{ content: string }>(base + '/documentation/' + format) })
  const [error, setError] = useState<unknown>()
  return <main className="page"><PageHead title="Documentation export" description="Preview and download artifacts generated from the saved schema.">
    <button onClick={() => { try { setError(undefined); exportDiagram(working) } catch (problem) { setError(problem) } }}>
      <ArrowDownToLine size={16}/> Download PNG diagram</button>
  </PageHead>
    {dirty && <div className="notice warning">Save your draft to include recent edits in the exports.</div>}
    <ErrorBox error={error || output.error}/>
    <div className="format-tabs" aria-label="Documentation formats">{Object.entries(formats).map(([id, [label]]) =>
      <button aria-pressed={format === id} className={format === id ? 'pressed' : ''} key={id} onClick={() => setParams({ format: id })}>{label}</button>)}</div>
    {format === 'sql' && <p className="muted export-note">Generated PostgreSQL DDL · unexecuted</p>}
    {output.data && <Code content={output.data.content} filename={formats[format][1]} sql={format === 'sql'}/>}
  </main>
}

function exportDiagram({ schema, layout }: Working) {
  const width = 240, header = 44, row = 22, pad = 28
  const nodes = schema.tables.map((table, i) => ({
    table, ...(layout[table.id] || { x: (i % 3) * 290, y: Math.floor(i / 3) * 220 }),
    height: header + row * Math.max(1, table.columns.length),
  }))
  if (!nodes.length) throw new Error('Add a table before exporting a diagram.')
  const left = Math.min(...nodes.map(item => item.x)) - pad
  const top = Math.min(...nodes.map(item => item.y)) - pad
  const right = Math.max(...nodes.map(item => item.x + width)) + pad
  const bottom = Math.max(...nodes.map(item => item.y + item.height)) + pad
  const scale = Math.min(2, 7000 / Math.max(right - left, bottom - top))
  if (scale < .18) throw new Error('The diagram spans too much space. Arrange tables closer before exporting.')
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil((right - left) * scale)
  canvas.height = Math.ceil((bottom - top) * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('PNG export is unavailable in this browser.')
  ctx.scale(scale, scale); ctx.translate(-left, -top)
  ctx.fillStyle = '#101418'; ctx.fillRect(left, top, right - left, bottom - top)
  const lookup = new Map(nodes.map(item => [item.table.id, item]))
  ctx.strokeStyle = '#78b8ad'; ctx.lineWidth = 1.5
  for (const node of nodes) for (const key of node.table.constraints) {
    const target = key.target && lookup.get(key.target)
    if (!target) continue
    const sx = node.x + width, sy = node.y + header / 2, tx = target.x, ty = target.y + header / 2
    ctx.beginPath(); ctx.moveTo(sx, sy)
    ctx.bezierCurveTo(sx + 90, sy - (node === target ? 90 : 0), tx - 90, ty - (node === target ? 90 : 0), tx, ty)
    ctx.stroke()
    ctx.beginPath(); ctx.moveTo(tx - 7, ty - 4); ctx.lineTo(tx, ty); ctx.lineTo(tx - 7, ty + 4); ctx.stroke()
  }
  for (const node of nodes) {
    const { table, x, y, height } = node
    ctx.fillStyle = '#1c2428'; ctx.fillRect(x, y, width, height)
    ctx.strokeStyle = '#465357'; ctx.strokeRect(x, y, width, height)
    ctx.fillStyle = '#c4ef81'; ctx.font = 'bold 14px system-ui'
    ctx.fillText(qname(table), x + 12, y + 26, width - 24)
    table.columns.forEach((column, i) => {
      const baseline = y + header + i * row + 10
      ctx.fillStyle = '#ecf0ec'; ctx.font = '12px monospace'
      ctx.fillText(column.name, x + 12, baseline, width * .52)
      ctx.fillStyle = '#acb9b7'
      ctx.fillText(typeLabel(column), x + 145, baseline, 87)
    })
  }
  const link = document.createElement('a'); link.download = 'schema-diagram.png'; link.href = canvas.toDataURL('image/png'); link.click()
}

