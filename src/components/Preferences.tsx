import type { FormEvent } from 'react'
import { Check } from 'lucide-react'
import { genres, type Familiarity, type Genre, type Preference } from '../movie-types'
import { PressButton, SelectionButton, FlowHeader } from './Controls'

const genreEntries = Object.entries(genres) as [Genre, string][]

const familiarityLabels: Record<Familiarity, string> = {
  known: 'Ismert filmet',
  hidden: 'Kevésbé ismert filmet',
  any: 'Jöhet mindkettő',
}
const familiarityOptions = Object.entries(familiarityLabels) as [Familiarity, string][]

export function GenrePicker({ selected, update, next }: { selected: Genre[]; update: (genres: Genre[]) => void; next: () => void }) {
  function toggleGenre(genre: Genre) {
    const changed = selected.includes(genre) ? selected.filter(value => value !== genre) : [...selected, genre]
    if (changed.length <= 3) update(changed)
  }

  return <>
    <FlowHeader kicker="1 / 2 · Beállítások" title="Milyen műfajhoz van kedved?">
      Válassz legalább egy, legfeljebb három műfajt.
    </FlowHeader>
    <div className="choice-grid">
      {genreEntries.map(([genre, label]) => {
        const pressed = selected.includes(genre)
        return <SelectionButton key={genre} className="choice-button" pressed={pressed}
          disabled={!pressed && selected.length === 3} onChoose={() => toggleGenre(genre)}>
          {pressed && <Check size={16} aria-hidden="true" />}
          <span>{label}</span>
        </SelectionButton>
      })}
    </div>
    <div className="flow-actions">
      <span className="muted genre-count" aria-live="polite" aria-atomic="true">
        {selected.length} / 3 kiválasztva
        <small aria-hidden={selected.length < 3}>Cseréhez vonj vissza egyet.</small>
      </span>
      <PressButton className="next-action" disabled={!selected.length} onClick={next}>Tovább</PressButton>
    </div>
  </>
}

interface FamiliarityPickerProps {
  selected: Familiarity | null
  update: (familiarity: Familiarity) => void
  submit: (event: FormEvent<HTMLFormElement>) => void
  submitLabel: string
  disabled?: boolean
}

export function FamiliarityPicker({ selected, update, submit, submitLabel, disabled }: FamiliarityPickerProps) {
  return <>
    <FlowHeader kicker="2 / 2 · Beállítások" title="Mennyire ismert filmet keresel?" />
    <form onSubmit={submit}>
      <div className="familiarity-list" role="group" aria-label="A film ismertsége">
        {familiarityOptions.map(([value, label]) =>
          <SelectionButton key={value} className="familiarity-option" pressed={selected === value}
            disabled={disabled} onChoose={() => update(value)}>
            <span>{label}</span>
          </SelectionButton>,
        )}
      </div>
      <div className="flow-actions"><button className="button primary" disabled={!selected || disabled}>{submitLabel}</button></div>
    </form>
  </>
}

export function SavedPreference({ preference }: { preference: Preference }) {
  return <p className="muted"><strong>Rögzített választásod</strong> · {preference.genres.map(genre => genres[genre]).join(', ')} · {familiarityLabels[preference.familiarity]}</p>
}
