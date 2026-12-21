import { Component, type ReactNode } from 'react'
import { saveSession } from './session'

export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  returnHome() {
    const url = new URL(location.href)
    if (!url.searchParams.has('room')) saveSession(null)
    url.searchParams.delete('room')
    history.replaceState(history.state, '', url)
    this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children

    return <main className="site-width flow">
      <div className="flow-header" role="alert">
        <h1>Az oldal átmenetileg nem érhető el</h1>
        <p>Az oldal betöltése közben hiba történt.</p>
      </div>
      <div className="flow-actions">
        <button className="button secondary" onClick={() => this.returnHome()}>Kezdőlap</button>
        <button className="button primary" onClick={() => this.setState({ failed: false })}>Újrapróbálás</button>
      </div>
    </main>
  }
}
