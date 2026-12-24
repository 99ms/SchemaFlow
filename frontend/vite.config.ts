import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': process.env.SCHEMAFLOW_API || 'http://127.0.0.1:8000' } },
  preview: { proxy: { '/api': process.env.SCHEMAFLOW_API || 'http://127.0.0.1:8000' } },
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
})
