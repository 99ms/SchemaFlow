let csrf = ''

export function setCsrf(value: string) { csrf = value }

export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) { super(message) }
}

export async function api<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (payload !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') headers['X-SchemaFlow-CSRF'] = csrf || 'anonymous'
  const result = await fetch('/api' + path, { method, credentials: 'same-origin', headers,
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}) })
  if (!result.ok) {
    const detail = (await result.json().catch(() => ({}))).detail
    const message = typeof detail === 'string' ? detail : Array.isArray(detail)
      ? detail.map(row => row.loc.slice(1).join('.') + ' ' + row.msg).join(' · ')
      : detail?.message || 'The request failed. Please try again.'
    throw new ApiError(result.status, message, detail)
  }
  return result.status === 204 ? undefined as T : result.json()
}

export function download(name: string, content: string, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

