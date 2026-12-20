import { useRef, useState } from 'react'
import { movieEntry } from '../../shared/movie-id'
import type { MovieMetadataById } from '../../shared/movie-metadata'
import type { Movie } from '../movie-types'
import { votes, type Vote, voteOptions } from '../results'
import { PressButton, SelectionButton, FlowHeader } from './Controls'
import { MovieCard } from './MovieCard'

interface VotingCardProps {
  movie: Movie
  metadata: MovieMetadataById
  currentIndex: number
  total: number
  context: string
  expandedMessage?: string
  opening: boolean
  posterFailed: boolean
  saving?: boolean
  onConfirm: (vote: Vote) => void
}

export function VotingCard({
  movie, metadata, currentIndex, total, context, expandedMessage, opening, posterFailed, saving, onConfirm,
}: VotingCardProps) {
  return <>
    <FlowHeader title="Szavazz a filmekre" />
    <Progress value={currentIndex + 1} total={total} label="film" context={context} />
    <MovieCard key={movie.id} movie={movie} metadata={movieEntry(metadata, movie.id)}
      opening={opening && currentIndex === 0} posterFailed={posterFailed} />
    <VoteControls key={`vote-${movie.id}`} onConfirm={onConfirm} last={currentIndex === total - 1} saving={saving} />
    {expandedMessage && currentIndex === 0 && <p className="flow-alert">{expandedMessage}</p>}
  </>
}

function Progress({ value, total, label, context }: { value: number; total: number; label: string; context?: string }) {
  const caption = `${value} / ${total} ${label}`
  return <div className="progress">
    <div className="progress-caption">
      <span aria-live="polite">{caption}</span>
      {context && <span>{context}</span>}
    </div>
    <progress value={value} max={total} aria-label={caption} />
  </div>
}

function VoteControls({ onConfirm, last, saving = false }: { onConfirm: (vote: Vote) => void; last: boolean; saving?: boolean }) {
  const [selected, setSelected] = useState<Vote | null>(null)
  const touchedGap = useRef(false)

  return <>
    <div className="vote-grid" role="group" aria-label="Szavazat"
      onPointerDown={event => {
        // Mobile browsers may retarget a tap in the gap to the nearest button.
        if (event.isPrimary) touchedGap.current = event.pointerType === 'touch'
          && document.elementFromPoint(event.clientX, event.clientY) === event.currentTarget
      }}
      onPointerCancel={() => { touchedGap.current = false }}
      onClickCapture={event => {
        if (touchedGap.current && event.detail > 0) event.stopPropagation()
        touchedGap.current = false
      }}>
      {voteOptions.map(vote => <SelectionButton key={vote} className="vote-button"
        pressed={selected === vote} disabled={saving} onChoose={() => setSelected(vote)}>
        {votes[vote]}
      </SelectionButton>)}
    </div>
    <div className="vote-actions">
      <PressButton className="vote-next next-action" disabled={!selected || saving}
        onClick={event => { if (selected && event.detail <= 1) onConfirm(selected) }}>
        {saving ? 'Mentés…' : last ? 'Szavazás befejezése' : 'Tovább'}
      </PressButton>
    </div>
  </>
}
