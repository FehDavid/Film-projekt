import { useState } from 'react'
import { Plus, UserRound } from 'lucide-react'
import type { PlayMode } from '../session'
import { PressButton, SelectionButton } from './Controls'

// A return to Home in the same document should not replay the opening.
let cinemaShown = false

export function Home({ selectedMode, choose, onStart, creatingRoom, error }: {
  selectedMode: PlayMode | null
  choose: (mode: PlayMode | 'join') => void
  onStart: (mode: PlayMode) => void
  creatingRoom: boolean
  error: string
}) {
  const [photo, setPhoto] = useState<'loading' | 'reveal' | 'ready' | 'failed'>('loading')

  function showCinema() {
    setPhoto(cinemaShown ? 'ready' : 'reveal')
    cinemaShown = true
  }

  return <main className="site-width home">
    <div className="home-copy">
      <h1 tabIndex={-1}>Kivel filmezel<br /><em>ma este?</em></h1>
      <p>Válaszd ki, milyen filmhez van kedved ma este.</p>
      <div className="mode-grid" role="group" aria-label="Játékmód választása">
        <SelectionButton className="mode-card" pressed={selectedMode === 'solo'} disabled={creatingRoom} onChoose={() => choose('solo')}>
          <span className="mode-people" aria-hidden="true"><UserRound size={40} /></span>
          <strong>Egyedül filmezek</strong><span className="mode-count">1 néző</span>
        </SelectionButton>
        <SelectionButton className="mode-card" pressed={selectedMode === 'group'} disabled={creatingRoom} onChoose={() => choose('group')}>
          <span className="mode-people" aria-hidden="true"><UserRound size={34} /><UserRound size={40} /><UserRound size={34} /></span>
          <strong>Társasággal filmezünk</strong><span className="mode-count">2–10 néző</span>
        </SelectionButton>
      </div>
      <div className={`home-start-slot${selectedMode === 'group' ? ' group-actions' : ''}`}>
        {selectedMode === 'group' ? <>
          <PressButton className="home-start" disabled={creatingRoom} onClick={() => onStart('group')}>
            <Plus size={18} aria-hidden /> {creatingRoom ? 'Szoba létrehozása…' : 'Szoba létrehozása'}
          </PressButton>
          <button className="button secondary" disabled={creatingRoom} onClick={() => choose('join')}>Csatlakozás kóddal</button>
        </> : <PressButton className="home-start" disabled={!selectedMode} onClick={() => onStart('solo')}>Kezdés</PressButton>}
      </div>
      {selectedMode === 'group' && error && <p className="flow-alert" role="alert">{error}</p>}
    </div>
    <div className={`home-visual${photo === 'reveal' ? ' cinema-reveal' : ''}`}>
      {photo !== 'failed' && <img className="home-photo" src="./cinema.jpg" alt="Üres moziterem, a vetítő fénye a széksorok fölött"
        width="1536" height="1024" fetchPriority="high" data-loading={photo === 'loading' || undefined}
        onLoad={showCinema} onError={() => setPhoto('failed')} />}
    </div>
  </main>
}
