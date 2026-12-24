import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { Code, ErrorBox } from './ui'

afterEach(cleanup)
describe('feedback controls', () => {
  it('surfaces a revision conflict in an accessible alert', () => {
    render(<ErrorBox error={new ApiError(409, 'The project was saved elsewhere.')}/>)
    expect(screen.getByRole('alert').textContent).toContain('saved elsewhere')
  })
  it('copies generated SQL as text and displays confirmation', async () => {
    const copy = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } })
    render(<Code content="DROP TABLE example;" filename="migration.sql" sql/>)
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await screen.findByRole('button', { name: 'Copied' })
    expect(copy).toHaveBeenCalledWith('DROP TABLE example;')
  })
})

