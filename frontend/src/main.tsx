import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { AccountPage, Auth, DashboardPage, ExamplesPage, ProjectsPage, Shell } from './app'
import { ProjectRoute } from './project-context'
import { DocumentationPage } from './export-page'
import { ProjectImport, WorkspaceImport } from './import-page'
import { HealthPage, ProjectOverview, ProjectSettings } from './project-pages'
import { StructuralPage, VersionsPage } from './version-pages'
import './style.css'

const Designer = lazy(async () => ({ default: (await import('./designer')).Designer }))
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
const router = createBrowserRouter([
  { path: '/login', element: <Auth key="login"/> },
  { path: '/register', element: <Auth key="register" register/> },
  { element: <Shell/>, children: [
    { index: true, element: <DashboardPage/> },
    { path: 'projects', element: <ProjectsPage/> },
    { path: 'examples', element: <ExamplesPage/> },
    { path: 'import', element: <WorkspaceImport/> },
    { path: 'account', element: <AccountPage/> },
    { path: 'projects/:projectId', element: <ProjectRoute/>, children: [
      { index: true, element: <ProjectOverview/> },
      { path: 'designer', element: <Suspense fallback={<div className="loading">Loading designer…</div>}><Designer/></Suspense> },
      { path: 'import', element: <ProjectImport/> },
      { path: 'health', element: <HealthPage/> },
      { path: 'versions', element: <VersionsPage/> },
      { path: 'compare', element: <StructuralPage key="compare"/> },
      { path: 'migration', element: <StructuralPage key="migration" migration/> },
      { path: 'documentation', element: <DocumentationPage/> },
      { path: 'settings', element: <ProjectSettings/> },
    ] },
  ] },
  { path: '*', element: <Navigate to="/" replace/> },
])
createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider></StrictMode>,
)

