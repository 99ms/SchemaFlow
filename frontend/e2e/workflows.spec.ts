import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const password = 'browser-example-password'
async function register(page: Page, alias = 'browser') {
  const email = alias + '@' + randomUUID().slice(0, 12) + '.example.test'
  await page.goto('/register')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  return email
}
async function table(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add table', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Table name').fill(name)
  await dialog.getByRole('button', { name: 'Create table' }).click()
  await expect(dialog).toBeHidden()
}
async function project(page: Page, name = 'Design fixture') {
  await page.getByRole('button', { name: 'New project' }).click()
  await page.getByLabel('Project name').fill(name)
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('region', { name: 'Schema diagram' })).toBeVisible()
}
async function createVersion(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Project', exact: true }).getByRole('link', { name: 'Versions', exact: true }).click()
  await page.getByRole('button', { name: 'Create version', exact: true }).click()
  await page.getByLabel('Version name').fill(name)
  await page.getByRole('dialog').getByRole('button', { name: 'Create version', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByRole('heading', { name: new RegExp(name) })).toBeVisible()
}

test('register, log in, design two related tables and reload the saved schema', async ({ page }) => {
  const email = await register(page)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await project(page)
  await table(page, 'customers')
  await table(page, 'orders')
  await page.getByRole('button', { name: 'Add column', exact: true }).click()
  await page.getByLabel('Column name').fill('customer_id')
  await page.getByRole('button', { name: 'Save column' }).click()
  await page.getByRole('button', { name: 'Add relationship' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Referenced table').selectOption({ label: 'public.customers' })
  await form.getByLabel('Source column 1').selectOption({ label: 'customer_id' })
  await form.getByLabel('Target column 1').selectOption({ label: 'id' })
  await form.getByRole('button', { name: 'Save relationship' }).click()
  await expect(page.getByText('1 relationship', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('All changes saved')).toBeVisible()
  await page.reload()
  await expect(page.getByText('1 relationship', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'orders column customer_id' })).toBeVisible()
})

test('import, inspect relationships, fix an issue and export generated SQL', async ({ page }) => {
  await register(page)
  await page.getByRole('link', { name: 'Import SQL', exact: true }).click()
  await page.getByLabel('PostgreSQL SQL').fill('CREATE TABLE parent (id INT PRIMARY KEY); CREATE TABLE child (parent_id INT REFERENCES parent);')
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByText('1 relationship', { exact: true })).toBeVisible()
  await expect(page.getByText('No primary key', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Import as new project' }).click()
  await expect(page.getByText('1 relationship', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'child column parent_id' }).click()
  await page.getByRole('button', { name: 'parent_id integer' }).click()
  await page.getByLabel('Primary key', { exact: true }).check()
  await page.getByRole('button', { name: 'Save column' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('All changes saved')).toBeVisible()
  await page.getByRole('link', { name: 'Export', exact: true }).last().click()
  await expect(page.getByText('Generated PostgreSQL DDL · unexecuted')).toBeVisible()
  const event = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  expect((await event).suggestedFilename()).toBe('schema.sql')
})

test('create schema versions, compare, and review a destructive migration', async ({ page }) => {
  await register(page)
  await project(page, 'Version fixture')
  await table(page, 'legacy_data')
  await createVersion(page, 'Baseline')
  await page.getByRole('link', { name: 'Designer', exact: true }).click()
  await page.getByRole('button', { name: 'Delete table', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete table', exact: true }).click()
  await createVersion(page, 'Cleanup')
  await page.getByRole('navigation', { name: 'Project', exact: true }).getByRole('link', { name: 'Compare', exact: true }).click()
  await page.getByLabel('Before').selectOption({ label: 'v1 · Baseline' })
  await page.getByLabel('After').selectOption({ label: 'v2 · Cleanup' })
  await page.getByRole('button', { name: 'Compare versions' }).click()
  await expect(page.getByText('1 removed', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Migration generator' }).click()
  await page.getByRole('button', { name: 'Generate migration' }).click()
  await expect(page.getByText('Potentially destructive', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/Deleted values and lossy conversions/)).toBeVisible()
})

test('warn before deleting a referenced column and restore relationships with undo', async ({ page }) => {
  await register(page)
  await page.getByRole('link', { name: 'Examples', exact: true }).click()
  await page.getByRole('article').filter({ hasText: 'E-commerce' }).getByRole('button', { name: 'Copy example' }).click()
  await page.getByRole('button', { name: /^customers 3$/ }).click()
  await page.getByRole('button', { name: 'Delete column id', exact: true }).click()
  await expect(page.getByRole('dialog').getByText(/orders_customer_fkey/)).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete column', exact: true }).click()
  await expect(page.getByText('4 relationships', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('5 relationships', { exact: true })).toBeVisible()
})

test('isolate projects across accounts', async ({ page, browser }) => {
  await register(page)
  await project(page, 'Private fixture')
  const privateUrl = page.url()
  const other = await browser.newPage()
  try {
    await register(other)
    await other.goto(privateUrl)
    await expect(other.getByRole('alert')).toHaveText('Project not found')
  } finally { await other.close() }
})

test('show a revision conflict and reload the saved schema', async ({ page }) => {
  await register(page)
  await project(page, 'Concurrent fixture')
  const projectId = new URL(page.url()).pathname.split('/')[2]
  const session = await (await page.request.get('/api/auth/session')).json()
  const path = '/api/projects/' + projectId + '/working'
  const { revision, schema, layout } = await (await page.request.get(path)).json()
  const remote = await page.request.put(path, {
    headers: { origin: 'http://127.0.0.1:5173', 'x-schemaflow-csrf': session.csrf },
    data: { revision, schema, layout },
  })
  expect(remote.status()).toBe(200)
  await table(page, 'unsaved_local')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Revision conflict')).toBeVisible()
  await page.getByRole('button', { name: 'Reload saved schema' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reload saved schema' }).click()
  await expect(page.getByText('All changes saved')).toBeVisible()
  await expect(page.getByRole('button', { name: /unsaved_local/ })).toHaveCount(0)
})

test('capture the real dashboard and designer for documentation', async ({ page }) => {
  test.skip(process.env.SCHEMAFLOW_SCREENSHOTS !== '1', 'Run with SCHEMAFLOW_SCREENSHOTS=1 to refresh the README images')
  await register(page, 'designer')
  await page.getByRole('link', { name: 'Examples', exact: true }).click()
  await page.getByRole('article').filter({ hasText: 'E-commerce' }).getByRole('button', { name: 'Copy example' }).click()
  await expect(page.getByText('5 relationships', { exact: true })).toBeVisible()
  await expect(page.locator('.react-flow__minimap-node')).toHaveCount(6)
  await expect(page.getByText('0 errors · 0 warnings')).toBeVisible()
  await page.getByRole('button', { name: 'Fit diagram', exact: true }).click()
  await page.getByRole('button', { name: 'orders column customer_id' }).click()
  await expect(page.getByRole('button', { name: 'orders_customer_fkey foreign', exact: true })).toBeVisible()
  await page.screenshot({ path: '../docs/designer.png', animations: 'disabled' })
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await expect(page.getByText('Customer data cleanup', { exact: true })).toBeVisible()
  await page.screenshot({ path: '../docs/dashboard.png', animations: 'disabled' })
})

test('browse examples and inspect tables on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await register(page)
  await page.getByRole('link', { name: 'Examples', exact: true }).click()
  await page.getByRole('article').filter({ hasText: 'Library management' }).getByRole('button', { name: 'Copy example' }).click()
  await page.getByRole('button', { name: /^books 3$/ }).click()
  await expect(page.getByRole('heading', { name: 'Table properties' })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `Horizontal overflow at ${width}px`).toBeLessThanOrEqual(width)
  }
})

