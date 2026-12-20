import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { StateIcon } from './Controls'

export function RoomInvite({ value, code = false }: { value: string; code?: boolean }) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle')
  const inviteInput = useRef<HTMLInputElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  const id = code ? 'invite-code' : 'invite'

  async function copyInvite(button: HTMLButtonElement) {
    if (copyStatus === 'copying') return
    setCopyStatus('copying')
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
        setCopyStatus('copied')
        return
      }
    } catch {
      // Some browsers still support copying the selected text after writeText fails.
    }

    const input = inviteInput.current
    if (!input) return
    input.focus({ preventScroll: true })
    input.select()
    input.setSelectionRange(0, input.value.length)
    try {
      if (document.execCommand('copy')) {
        input.setSelectionRange(0, 0)
        button.focus({ preventScroll: true })
        setCopyStatus('copied')
        return
      }
    } catch {
      // Leave the link selected for manual copying if both methods are blocked.
    }
    setCopyStatus('manual')
  }

  return <div className={code ? 'field room-code' : 'field'}>
    <label htmlFor={id}>{code ? 'Szobakód' : 'Meghívó link'}</label>
    <div className="invite-row">
      <input ref={inviteInput} readOnly id={id} value={value}
        onClick={code && copyStatus !== 'manual' ? () => copyButton.current?.click() : undefined} />
      <button ref={copyButton} type="button" className="button secondary" aria-disabled={copyStatus === 'copying'}
        data-pulse={copyStatus === 'copied' || undefined} onClick={event => void copyInvite(event.currentTarget)}>
        <StateIcon>
          <Copy data-active={copyStatus !== 'copied'} />
          <Check data-active={copyStatus === 'copied'} />
        </StateIcon>
        {code ? 'Kód másolása' : 'Link másolása'}
      </button>
    </div>
    <span className="muted invite-status" role="status">
      {copyStatus === 'copied' && (code ? 'Kód másolva.' : 'Link másolva.')}
      {copyStatus === 'manual' && (code ? 'A kódot kijelöltük. Innen kézzel másolhatod.' : 'A linket kijelöltük. Innen kézzel másolhatod.')}
    </span>
  </div>
}
