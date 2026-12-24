import { useState, useEffect, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowDownToLine, ArrowRight, ArrowUpRight, Boxes, Database, Folder, GitBranch, LayoutDashboard,
  LogOut, Moon, Plus, Settings2, Table2, Upload, Workflow } from 'lucide-react'
import { Link, Navigate, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { api, setCsrf, ApiError } from './api'
import { dateLabel, type Dashboard, type Example, type Project, type ProjectSummary, type Theme, type User } from './model'
import { Confirm, Dialog, Empty, ErrorBox, Logo, PageHead, type ConfirmData } from './ui'

export function useSession() {
  return useQuery({ queryKey: ['session'], retry: false, staleTime: Infinity, queryFn: async () => {
    try { const user = await api<User>('/auth/session'); setCsrf(user.csrf); return user }
    catch (error) { if (error instanceof ApiError && error.status === 401) { setCsrf(''); return null } throw error }
  } })
}

export function Auth({ register = false }: { register?: boolean }) {
  const account = useSession()
  const query = useQueryClient()
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  if (account.data) return <Navigate to="/" replace/>
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setPending(true); setError(undefined)
    try {
      const user = await api<User>('/auth/' + (register ? 'register' : 'login'), 'POST',
        { email: values.get('email'), password: values.get('password') })
      setCsrf(user.csrf); query.setQueryData(['session'], user)
      navigate('/')
    } catch (problem) { setError(problem) } finally { setPending(false) }
  }
  return <div className="auth-layout">
    <div className="auth-form-area">
      <Logo/>
      <main className="auth-form"><span className="eyebrow"><span className="status-dot"/> SCHEMA WORKSPACE</span>
        <h1>{register ? 'Create an account' : 'Welcome back'}</h1>
        <p>{register ? 'Start designing your first PostgreSQL schema.' : 'Sign in to your SchemaFlow workspace.'}</p>
        <form onSubmit={submit} className="stack">
          <label>Email address<input autoComplete="email" type="email" name="email" placeholder="you@example.com" required/></label>
          <label>Password<input autoComplete={register ? 'new-password' : 'current-password'} type="password" name="password"
            minLength={12} maxLength={256} placeholder={register ? 'At least 12 characters' : 'Enter your password'} required/></label>
          <ErrorBox error={error || account.error}/>
          <button className="primary auth-submit" disabled={pending}>{register ? 'Create account' : 'Sign in'} <ArrowRight size={17}/></button>
        </form>
        <p className="auth-switch">{register ? 'Already have an account?' : 'New to SchemaFlow?'}{' '}
          <Link to={register ? '/login' : '/register'}>{register ? 'Sign in' : 'Create an account'}</Link></p>
      </main>
      <div className="auth-foot"><Database size={14}/> PostgreSQL schema design and migration review</div>
    </div>
    <aside className="auth-art" aria-label="Illustration of the relationships between projects, tables, and schema versions">
      <div className="auth-art-heading"><span className="eyebrow">DESIGN · COMPARE · MIGRATE</span><h2>See how your<br/>database fits together.</h2></div>
      <div className="art-graph" aria-hidden="true">
        <svg viewBox="0 0 640 360" preserveAspectRatio="none"><path d="M266 146 H327 Q345 146 345 128 V110 Q345 93 362 93 H412 M266 160 H327 Q345 160 345 178 V259 Q345 277 363 277 H412" /></svg>
        <div className="art-table art-projects"><strong><Table2 size={16}/> projects</strong><span><b>PK</b> id <i>uuid</i></span><span>name <i>text</i></span><span>created_at <i>timestamptz</i></span></div>
        <div className="art-table art-tables"><strong><Table2 size={16}/> tables</strong><span><b>PK</b> id <i>uuid</i></span><span><b>FK</b> project_id <i>uuid</i></span><span>name <i>text</i></span></div>
        <div className="art-table art-versions"><strong><GitBranch size={16}/> schema_versions</strong><span><b>PK</b> id <i>uuid</i></span><span><b>FK</b> project_id <i>uuid</i></span><span>snapshot <i>jsonb</i></span></div>
      </div>
    </aside>
  </div>
}

export function Shell() {
  const session = useSession()
  const query = useQueryClient()
  const navigate = useNavigate()
  const [error, setError] = useState<unknown>()
  const theme = session.data?.preferences.theme || 'dark'
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  if (session.isPending) return <div className="loading">Loading workspace…</div>
  if (session.error) return <main className="loading"><ErrorBox error={session.error}/><button onClick={() => session.refetch()}>Retry</button></main>
  if (!session.data) return <Navigate to="/login" replace/>
  const user = session.data
  return <div className="shell">
    <aside className="sidebar">
      <Link to="/" className="logo-link" aria-label="SchemaFlow dashboard"><Logo/></Link>
      <div className="sidebar-content"><span className="sidebar-label">WORKSPACE</span>
        <nav aria-label="Workspace">
          <NavLink to="/" end aria-label="Dashboard"><LayoutDashboard size={17}/> <span>Dashboard</span></NavLink>
          <NavLink to="/projects" aria-label="Projects"><Folder size={17}/> <span>Projects</span></NavLink>
          <NavLink to="/import" aria-label="SQL import"><Upload size={17}/> <span>SQL import</span></NavLink>
          <NavLink to="/examples" aria-label="Examples"><Boxes size={17}/> <span>Examples</span></NavLink>
        </nav>
      </div>
      <div className="sidebar-bottom">
        <NavLink to="/account" aria-label="Account settings"><Settings2 size={17}/> <span>Account settings</span></NavLink>
        <div className="profile">
          <div className="avatar">{user.email.slice(0, 1).toUpperCase()}</div>
          <div><strong>{user.email.split('@')[0]}</strong><small>{user.email}</small></div>
          <button className="icon" aria-label="Sign out" title="Sign out" onClick={async () => {
            try { await api('/auth/logout', 'POST'); setCsrf(''); query.clear(); query.setQueryData(['session'], null); navigate('/login') }
            catch (problem) { setError(problem) }
          }}><LogOut size={16}/></button>
        </div>
      </div>
    </aside>
    <div className="shell-body"><ErrorBox error={error}/><Outlet/></div>
  </div>
}

export function WorkspaceHeader({ page, children }: { page: string; children?: React.ReactNode }) {
  return <div className="workspace-header"><div className="breadcrumb"><Database size={15}/><span>Workspace</span><i>/</i><strong>{page}</strong></div>{children}</div>
}

function ProjectForm({ close }: { close: () => void }) {
  const navigate = useNavigate()
  const query = useQueryClient()
  const [error, setError] = useState<unknown>()
  const [pending, setPending] = useState(false)
  return <Dialog title="New project" close={close}>
    <form className="stack" onSubmit={async event => {
      event.preventDefault(); setPending(true); setError(undefined)
      const data = new FormData(event.currentTarget)
      try {
        const project = await api<Project>('/projects', 'POST', { name: data.get('name'), description: data.get('description') })
        void query.invalidateQueries({ queryKey: ['projects'] }); void query.invalidateQueries({ queryKey: ['dashboard'] })
        close(); navigate('/projects/' + project.id + '/designer')
      } catch (problem) { setError(problem) } finally { setPending(false) }
    }}>
      <label>Project name<input name="name" autoFocus required maxLength={120} placeholder="Customer database"/></label>
      <label>Description<textarea name="description" maxLength={4000} rows={3} placeholder="What does this database support?"/></label>
      <label>Dialect<input value="PostgreSQL" readOnly/></label>
      <ErrorBox error={error}/>
      <div className="dialog-actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={pending}>Create project</button></div>
    </form>
  </Dialog>
}

function ProjectList({ items }: { items: ProjectSummary[] }) {
  return items.length ? <div className="project-list">{items.map(project =>
    <Link className="project-row" to={'/projects/' + project.id} key={project.id}>
      <span className="object-icon"><Database size={18}/></span>
      <span className="project-title"><strong>{project.name}</strong><small>{project.description || 'PostgreSQL schema'}</small></span>
      <span className="project-count"><Table2 size={14}/> {project.table_count} {project.table_count === 1 ? 'table' : 'tables'}</span>
      <span className="project-date">{dateLabel(project.updated_at)}</span><ArrowUpRight size={16}/>
    </Link>)}</div> : <Empty title="No projects yet">Create a project, import SQL, or copy an example to get started.</Empty>
}

export function DashboardPage() {
  const [create, setCreate] = useState(false)
  const query = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard') })
  const data = query.data
  return <><WorkspaceHeader page="Dashboard"/>
    <main className="page">
      <PageHead title="Dashboard" description="Your PostgreSQL projects, schemas, and version history.">
        <Link className="button" to="/import"><Upload size={16}/> Import SQL</Link>
        <button className="primary" onClick={() => setCreate(true)}><Plus size={18}/> New project</button>
      </PageHead>
      <ErrorBox error={query.error}/>
      {data ? <>
        <div className="metrics">
          {[[Folder, 'Projects', data.projects], [Table2, 'Designed tables', data.tables], [GitBranch, 'Saved versions', data.versions],
            [Activity, 'Projects with errors', data.projects_with_errors]].map(([Icon, label, count]) => {
            const MetricIcon = Icon as typeof Folder
            return <div className="metric" key={String(label)}><div><MetricIcon size={16}/>{String(label)}</div><strong>{String(count)}</strong></div>
          })}
        </div>
        <div className="dashboard-grid">
          <section className="panel"><div className="section-head"><h2>Recent projects</h2><Link to="/projects">View projects <ArrowRight size={14}/></Link></div>
            <ProjectList items={data.recent}/>
          </section>
          <section className="panel"><div className="section-head"><h2>Recent versions</h2><GitBranch size={16}/></div>
            {data.recent_versions.length ? data.recent_versions.map(version =>
              <Link className="version-activity" key={version.id} to={'/projects/' + version.project_id + '/versions?version=' + version.id}>
                <span className="object-icon"><GitBranch size={16}/></span><span><strong>{version.name || 'Version ' + version.number}</strong>
                  <small>{version.project_name} · {dateLabel(version.created_at)}</small></span></Link>)
              : <Empty title="No versions saved">Snapshots appear here when you save a schema version.</Empty>}
          </section>
        </div>
      </> : query.isPending && <div className="loading">Loading dashboard…</div>}
      <section className="example-banner"><div className="example-banner-icon"><Workflow size={25}/></div>
        <div><h2>Explore a sample schema</h2><p>Open a working example with relationships, constraints, and indexes.</p></div>
        <Link className="button" to="/examples">Browse examples <ArrowRight size={16}/></Link>
      </section>
    </main>
    {create && <ProjectForm close={() => setCreate(false)}/>}
  </>
}

export function ProjectsPage() {
  const [create, setCreate] = useState(false)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('updated')
  const [error, setError] = useState<unknown>()
  const [pending, setPending] = useState(false)
  const navigate = useNavigate()
  const client = useQueryClient()
  const projects = useQuery({ queryKey: ['projects', search, sort], queryFn: () =>
    api<ProjectSummary[]>('/projects?' + new URLSearchParams({ q: search, sort })) })
  return <><WorkspaceHeader page="Projects"/><main className="page">
    <PageHead title="Projects" description="Manage your database design projects.">
      <label className="button file-button"><ArrowDownToLine size={16}/> {pending ? 'Importing…' : 'Import backup'}<input type="file" aria-label="Import backup" accept=".json,application/json"
        disabled={pending} onChange={async event => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''
          if (!file) return
          setPending(true); setError(undefined)
          try {
            if (file.size > 2 * 1024 * 1024) throw new Error('Project backups are limited to 2 MB.')
            const project = await api<Project>('/projects/backup', 'POST', JSON.parse(await file.text()))
            void client.invalidateQueries({ queryKey: ['projects'] }); void client.invalidateQueries({ queryKey: ['dashboard'] })
            navigate('/projects/' + project.id)
          } catch (problem) { setError(problem) } finally { setPending(false) }
        }}/></label>
      <button className="primary" onClick={() => setCreate(true)}><Plus size={17}/> New project</button>
    </PageHead>
    <div className="list-toolbar"><input aria-label="Search projects" placeholder="Search projects…" value={search} onChange={event => setSearch(event.target.value)}/>
      <select aria-label="Sort projects" value={sort} onChange={event => setSort(event.target.value)}>
        <option value="updated">Recently edited</option><option value="name">Name</option><option value="created">Recently created</option>
      </select></div>
    <ErrorBox error={error || projects.error}/>
    <section className="panel">{projects.data && (search && !projects.data.length ? <Empty title="No matching projects"/> : <ProjectList items={projects.data}/>)}</section>
  </main>{create && <ProjectForm close={() => setCreate(false)}/>}</>
}

export function ExamplesPage() {
  const query = useQuery({ queryKey: ['examples'], queryFn: () => api<Example[]>('/examples') })
  const client = useQueryClient()
  const navigate = useNavigate()
  const [pending, setPending] = useState('')
  const [error, setError] = useState<unknown>()
  return <><WorkspaceHeader page="Examples"/><main className="page">
    <PageHead title="Example schemas" description="Copy a sample into your workspace and edit it as your own project."/>
    <ErrorBox error={error || query.error}/>
    <div className="examples-grid">{query.data?.map(example => <article className="panel example-card" key={example.id}>
      <span className="object-icon"><Database size={19}/></span><span className="eyebrow">EXAMPLE · {example.tables} TABLES</span>
      <h2>{example.name}</h2><p>{example.description}</p>
      <button disabled={!!pending} onClick={async () => {
        setError(undefined); setPending(example.id)
        try {
          const project = await api<Project>('/examples/' + example.id, 'POST')
          void client.invalidateQueries({ queryKey: ['dashboard'] }); void client.invalidateQueries({ queryKey: ['projects'] })
          navigate('/projects/' + project.id + '/designer')
        } catch (problem) { setError(problem) } finally { setPending('') }
      }}>{pending === example.id ? 'Copying…' : 'Copy example'} <ArrowRight size={16}/></button>
    </article>)}</div>
  </main></>
}

export function AccountPage() {
  const session = useSession()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [message, setMessage] = useState('')
  const [error, setError] = useState<unknown>()
  const [confirm, setConfirm] = useState<ConfirmData>()
  const [password, setPassword] = useState('')
  async function update(path: string, data: unknown, success: string) {
    setMessage(''); setError(undefined)
    try {
      const user = await api<User>('/auth/' + path, 'PUT', data)
      setCsrf(user.csrf); client.setQueryData(['session'], user); setMessage(success)
      return true
    } catch (problem) { setError(problem); return false }
  }
  return <><WorkspaceHeader page="Account settings"/><main className="page narrow">
    <PageHead title="Account settings" description={session.data?.email}/>
    <ErrorBox error={error}/>{message && <div className="notice success" role="status">{message}</div>}
    <section className="panel padded stack"><h2><Moon size={18}/> Appearance</h2>
      <label>Theme<select value={session.data?.preferences.theme} onChange={event => void update('preferences', { theme: event.target.value as Theme }, 'Theme updated')}>
        <option value="dark">Dark</option><option value="light">Light</option><option value="amoled">AMOLED</option>
      </select></label>
    </section>
    <form className="panel padded stack" onSubmit={async event => {
      event.preventDefault(); const form = event.currentTarget; const data = new FormData(form)
      if (await update('password', Object.fromEntries(data), 'Password changed. Other sessions have ended.')) form.reset()
    }}><h2>Change password</h2>
      <label>Current password<input type="password" name="password" required minLength={12} maxLength={256} autoComplete="current-password"/></label>
      <label>New password<input type="password" name="new_password" required minLength={12} maxLength={256} autoComplete="new-password"/></label>
      <div><button className="primary">Update password</button></div>
    </form>
    <form className="panel padded stack" onSubmit={event => {
      event.preventDefault(); setConfirm({ title: 'Delete your account?', body: 'This permanently removes your account, projects, and all saved schema versions.',
        label: 'Permanently delete account', run: async () => {
          await api('/auth/account', 'DELETE', { password }); setCsrf(''); client.clear(); client.setQueryData(['session'], null); navigate('/register')
        } })
    }}><h2>Delete account</h2><p>Your account, working schemas, and version history will be permanently removed.</p>
      <label>Confirm with your password<input type="password" autoComplete="current-password" required minLength={12} maxLength={256}
        value={password} onChange={event => setPassword(event.target.value)}/></label>
      <div><button className="danger-button">Delete account</button></div>
    </form>
    {confirm && <Confirm data={confirm} close={() => setConfirm(undefined)}/>}
  </main></>
}

