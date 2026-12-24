import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Check, Copy, Download, X } from 'lucide-react'
import { download, errorText } from './api'

export function Logo() {
  return <span className="brand"><svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="currentColor"/>
    <path d="M10 10.5h6.5m-3.25 0v11m0-5.5h7m0-5.5v11m-10.25 0h6.5m.5-11H23m-6 11h6" stroke="#172004" strokeWidth="1.7" strokeLinecap="round"/>
    <circle cx="13.25" cy="16" r="1.8" fill="#172004"/><circle cx="20.25" cy="16" r="1.8" fill="#172004"/>
  </svg><span>Schema<span className="brand-end">Flow</span></span></span>
}
export function ErrorBox({ error }: { error: unknown }) {
  return error ? <div className="notice danger" role="alert"><AlertCircle size={17}/><span>{errorText(error)}</span></div> : null
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children && <div>{children}</div>}</div>
}
export function PageHead({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <header className="page-head"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children && <div className="actions">{children}</div>}</header>
}
export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close() }, [])
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-head"><h2>{title}</h2><button className="icon" aria-label="Close dialog" onClick={close}><X size={18}/></button></div>
    {children}
  </dialog>
}
export type ConfirmData = { title: string; body: ReactNode; label: string; run: () => void | Promise<void>; danger?: boolean }
export function Confirm({ data, close }: { data: ConfirmData; close: () => void }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  return <Dialog title={data.title} close={close}>
    <div className="dialog-text">{data.body}</div>
    <ErrorBox error={error}/>
    <div className="dialog-actions"><button onClick={close} autoFocus>Cancel</button>
      <button className={data.danger === false ? 'primary' : 'danger-button'} disabled={pending} onClick={async () => {
        setPending(true); setError(undefined)
        try { await data.run(); close() } catch (problem) { setError(problem) } finally { setPending(false) }
      }}>{data.label}</button></div>
  </Dialog>
}
const sqlWords = /('(?:''|[^'])*'|"(?:[^"]|"")*"|\b(?:CREATE|ALTER|DROP|TABLE|SCHEMA|ADD|CONSTRAINT|INDEX|PRIMARY|KEY|FOREIGN|REFERENCES|NOT|NULL|BEGIN|COMMIT|DEFAULT|CHECK|UNIQUE|COMMENT|ON|SET|TYPE|RENAME|SELECT|FROM|WHERE)\b)/gi
export function Code({ content, filename, sql = false }: { content: string; filename: string; sql?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<unknown>()
  return <section className="code-box"><header><span>{filename}</span><div className="actions">
    <button onClick={async () => {
      try { await navigator.clipboard.writeText(content); setCopied(true); setTimeout(() => setCopied(false), 1800) }
      catch (problem) { setError(problem) }
    }}>{copied ? <Check size={15}/> : <Copy size={15}/>} {copied ? 'Copied' : 'Copy'}</button>
    <button onClick={() => download(filename, content)}><Download size={15}/> Download</button>
  </div></header><ErrorBox error={error}/>
  <pre tabIndex={0}><code>{sql ? content.split(sqlWords).map((part, i) =>
    i % 2 ? <span key={i} className={part.startsWith("'") || part.startsWith('"') ? 'syntax-string' : 'syntax-keyword'}>{part}</span> : part) : content}</code></pre>
  </section>
}

