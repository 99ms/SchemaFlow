import { ArrowUpRight, ChevronRight, Database, FileCode2, GitBranch, GitCompare, HeartPulse, LayoutGrid, Settings2, Upload, Workflow } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useBlocker, useParams } from 'react-router-dom'
import { useStore } from 'zustand'
import { api, ApiError, download } from './api'
import { createEditor, layoutTables } from './editor-state'
import { type Project, type Working } from './model'
import { Confirm, ErrorBox } from './ui'

type EditorStore = ReturnType<typeof createEditor>
type ProjectContext = {
  project: Project; store: EditorStore; base: string; save: () => Promise<number>
  saving: boolean; error: unknown; conflict: boolean; reload: () => Promise<void>
  replace: (next: Project) => void; updateMeta: (next: Project) => void
}
const Context = createContext<ProjectContext | null>(null)
export function useProject() {
  const context = useContext(Context)
  if (!context) throw new Error('Project context is missing')
  return context
}
export const useEditor = <T,>(selector: (state: ReturnType<EditorStore['getState']>) => T) => useStore(useProject().store, selector)

export const workingFrom = (item: Working): Working => ({ schema: item.schema, layout: { ...layoutTables(item.schema), ...item.layout } })
export function ProjectRoute() {
  const { projectId } = useParams()
  const query = useQuery({ queryKey: ['project', projectId], queryFn: () => api<Project>('/projects/' + projectId), staleTime: Infinity })
  if (query.isPending) return <div className="loading">Loading project…</div>
  if (query.error || !query.data) return <main className="page"><ErrorBox error={query.error}/><Link to="/projects">Back to projects</Link></main>
  return <ProjectSession key={query.data.id} initial={query.data}><ProjectNavigation/><Outlet/></ProjectSession>
}

function ProjectSession({ initial, children }: { initial: Project; children: ReactNode }) {
  const [project, setProject] = useState(initial)
  const [store] = useState(() => createEditor(workingFrom(initial), initial.revision))
  const base = '/projects/' + project.id
  const client = useQueryClient()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>()
  const inflight = useRef<Promise<number> | null>(null)
  const dirty = useStore(store, state => state.working !== state.persisted)
  const working = useStore(store, state => state.working)
  const conflict = error instanceof ApiError && error.status === 409
  const updateMeta = useCallback((next: Project) => {
    setProject(next)
    client.setQueryData(['project', next.id], next)
    void client.invalidateQueries({ queryKey: ['projects'] })
    void client.invalidateQueries({ queryKey: ['dashboard'] })
  }, [client])
  const replace = useCallback((next: Project) => {
    store.getState().replace(workingFrom(next), next.revision)
    updateMeta(next); setError(undefined)
  }, [store, updateMeta])
  const reload = useCallback(async () => { replace(await api<Project>(base)) }, [base, replace])
  const save = useCallback(async (): Promise<number> => {
    if (inflight.current) return inflight.current
    const snapshot = store.getState()
    if (snapshot.working === snapshot.persisted) return snapshot.revision
    setSaving(true); setError(undefined)
    const operation = api<{ revision: number }>(base + '/working', 'PUT', {
      ...snapshot.working, revision: snapshot.revision,
    }).then(result => {
      store.getState().saved(snapshot.working, result.revision)
      setProject(previous => ({ ...previous, ...snapshot.working, revision: result.revision }))
      client.setQueryData<Project>(['project', project.id], previous =>
        previous && { ...previous, ...snapshot.working, revision: result.revision })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
      return result.revision
    }).catch(problem => {
      setError(problem); throw problem
    }).finally(() => { inflight.current = null; setSaving(false) })
    inflight.current = operation
    return operation
  }, [base, client, project.id, store])
  useEffect(() => {
    if (!dirty || saving || error || !project.preferences.autosave) return
    const timer = setTimeout(() => { void save().catch(() => undefined) }, 1100)
    return () => clearTimeout(timer)
  }, [dirty, working, saving, error, project.preferences.autosave, save])
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty])
  const blocker = useBlocker(({ nextLocation }) => {
    const state = store.getState()
    return state.working !== state.persisted && nextLocation.pathname !== base && !nextLocation.pathname.startsWith(base + '/')
  })
  return <Context.Provider value={{ project, store, base, save, saving, error, conflict, reload, replace, updateMeta }}>
    {children}
    {blocker.state === 'blocked' && <Confirm close={() => blocker.reset?.()} data={{
      title: 'Leave with unsaved changes?', label: 'Leave project',
      body: <><p>Unsaved edits will be discarded when you leave this project.</p><button onClick={() => download('schemaflow-draft.json', JSON.stringify(working, null, 2))}>Download draft</button></>,
      run: () => { blocker.proceed?.() },
    }}/>}
  </Context.Provider>
}

const tabs = [
  ['', 'Overview', LayoutGrid], ['/designer', 'Designer', Workflow], ['/import', 'SQL import', Upload],
  ['/health', 'Health', HeartPulse], ['/versions', 'Versions', GitBranch], ['/compare', 'Compare', GitCompare],
  ['/migration', 'Migration', ArrowUpRight], ['/documentation', 'Export', FileCode2], ['/settings', 'Settings', Settings2],
] as const

function ProjectNavigation() {
  const { base, project } = useProject()
  return <><div className="workspace-header"><div className="breadcrumb"><Database size={15}/><Link to="/projects">Projects</Link><ChevronRight size={14}/>
    <strong>{project.name}</strong></div><span className="dialect"><span className="status-dot"/> PostgreSQL</span></div>
    <nav className="project-tabs" aria-label="Project">{tabs.map(([path, label, Icon]) =>
      <NavLink key={path} to={base + path} end><Icon size={15}/>{label}</NavLink>)}</nav>
  </>
}

