import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

test('measure designer load, table search, and fit on a 100-table schema', async ({ page, browser }) => {
  test.skip(process.env.SCHEMAFLOW_BENCHMARK !== '1', 'Use SCHEMAFLOW_BENCHMARK=1 to run the local performance benchmark')
  await page.goto('/register')
  await page.getByLabel('Email address').fill(randomUUID() + '@example.test')
  await page.getByLabel('Password', { exact: true }).fill('benchmark-password-example')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  const session = await (await page.request.get('/api/auth/session')).json()
  const backup = JSON.parse(readFileSync('../backend/.local-benchmark.json', 'utf8'))
  const create = await page.request.post('/api/projects/backup', {
    data: backup, headers: { origin: 'http://127.0.0.1:5173', 'x-schemaflow-csrf': session.csrf },
  })
  expect(create.status()).toBe(201)
  const project = await create.json()
  const samples: Record<string, number[]> = { designer: [], search: [], fit: [] }
  const frame = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  for (let i = 0; i < 5; i++) {
    let start = performance.now()
    await page.goto('/projects/' + project.id + '/designer')
    await expect(page.getByText('200 relationships', { exact: true })).toBeVisible()
    await expect(page.locator('.diagram-table').first()).toBeVisible()
    await frame()
    samples.designer.push(performance.now() - start)
    start = performance.now()
    await page.getByRole('textbox', { name: 'Find tables' }).fill('entity_055')
    await expect(page.locator('.explorer-item')).toHaveCount(1)
    await frame()
    samples.search.push(performance.now() - start)
    const zoom = page.locator('.editor-status span').filter({ hasText: /^\d+%$/ })
    const fitted = await zoom.innerText()
    await page.locator('.react-flow__controls-zoomin').click()
    await expect(zoom).not.toHaveText(fitted)
    start = performance.now()
    await page.getByRole('button', { name: 'Fit diagram' }).click()
    await expect(zoom).toHaveText(fitted)
    await frame()
    samples.fit.push(performance.now() - start)
  }
  console.log(JSON.stringify({ browser: browser.version(), viewport: page.viewportSize(),
    median_ms: Object.fromEntries(Object.entries(samples).map(([name, values]) =>
      [name, Number(values.sort((a, b) => a - b)[2].toFixed(2))])), samples: 5 }))
})

