if (!new URLSearchParams(location.search).has('room')) {
  let hasSavedSession = false
  try {
    hasSavedSession = sessionStorage.getItem('ma-nalam-film-session-v1') !== null
  } catch {
    // The home screen still renders when the browser blocks session storage.
  }
  if (!hasSavedSession) {
    const link = document.createElement('link')
    link.rel = 'preload'
    link.as = 'image'
    link.href = '/cinema.jpg'
    link.fetchPriority = 'high'
    document.head.append(link)
  }
}
