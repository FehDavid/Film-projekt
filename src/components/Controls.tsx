import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'

export function PressButton({ className = '', ...props }: ComponentPropsWithoutRef<'button'>) {
  // Touch browsers may defer :active until the tap has already ended.
  const [touching, setTouching] = useState(false)
  return <button type="button" className={`button primary press-feedback ${className}`}
    data-touching={touching || undefined}
    onPointerDown={event => {
      if (event.pointerType === 'touch' && event.isPrimary) setTouching(true)
    }}
    onPointerUp={() => setTouching(false)}
    onPointerCancel={() => setTouching(false)}
    {...props} />
}

interface SelectionButtonProps {
  className: string
  pressed: boolean
  disabled?: boolean
  onChoose: () => void
  children: ReactNode
}

export function SelectionButton({ className, pressed, disabled, onChoose, children }: SelectionButtonProps) {
  // A restored selection is already pressed when the button mounts.
  const [activated, setActivated] = useState(false)
  return <button type="button" className={className} aria-pressed={pressed} disabled={disabled}
    data-pulse={activated && pressed || undefined} onClick={() => {
      setActivated(true)
      onChoose()
    }}>
    {children}
  </button>
}

export function NicknameField({ value, update, busy, tooLong }: {
  value: string; update: (value: string) => void; busy: boolean; tooLong: boolean
}) {
  return <div className="field">
    <label htmlFor="nickname">Beceneved</label>
    <input required id="nickname" autoComplete="nickname" placeholder="Írd be a neved" value={value} disabled={busy}
      aria-invalid={tooLong} aria-describedby={tooLong ? 'nickname-limit' : undefined}
      onChange={event => update(event.target.value)} />
    {tooLong && <span id="nickname-limit" className="muted">A becenév legfeljebb 24 karakter lehet.</span>}
  </div>
}

export function FlowHeader({ kicker, title, children }: { kicker?: string; title: string; children?: ReactNode }) {
  return <div className="flow-header">
    {kicker && <p className="flow-kicker">{kicker}</p>}
    <h1 tabIndex={-1}>{title}</h1>
    {children && <p>{children}</p>}
  </div>
}

// Keep the same first child of <main> while the next screen becomes interactive.
export function AssemblyCard({ visible = false, hidden = false }: { visible?: boolean; hidden?: boolean }) {
  return <div className="assembly-card" hidden={hidden} aria-hidden={!visible}>
    <div className="assembly-status" role="status">
      <span className="assembly-indicator" aria-hidden />
      <p>A szavazólista összeállítása…</p>
    </div>
  </div>
}

export function StateIcon({ children }: { children: ReactNode }) {
  return <span className="state-icon" aria-hidden="true">{children}</span>
}
