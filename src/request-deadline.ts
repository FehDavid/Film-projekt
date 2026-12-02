export function requestDeadline(timeoutMs: number, parent?: AbortSignal) {
  const controller = new AbortController()
  const cancel = () => controller.abort(parent?.reason)
  const timer = setTimeout(() => controller.abort(new DOMException('The operation timed out', 'TimeoutError')), timeoutMs)

  if (parent?.aborted) cancel()
  else parent?.addEventListener('abort', cancel, { once: true })

  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timer)
      parent?.removeEventListener('abort', cancel)
    },
  }
}
