import { Logger } from '@nestjs/common'

type ErrorCategory = 'http' | 'socket' | 'database' | 'lifecycle'

interface ServiceAlert {
  event: 'service_alert'
  category: ErrorCategory
  failures: number
  timestamp: string
}

interface MonitorOptions {
  now?: () => number
  log?: (entry: object) => void
  notify?: (alert: ServiceAlert) => Promise<void>
}

const windowMs = 60_000
const alertIntervalMs = 5 * windowMs
const logger = new Logger('ErrorMonitor')

export class ErrorMonitor {
  private readonly windows = new Map<ErrorCategory, { started: number; failures: number; lastAlert: number }>()
  private readonly now: () => number
  private readonly log: (entry: object) => void
  private readonly notify?: MonitorOptions['notify']

  constructor({ now = Date.now, log = entry => logger.error(JSON.stringify(entry)), notify }: MonitorOptions = {}) {
    this.now = now
    this.log = log
    this.notify = notify
  }

  report(category: ErrorCategory, requestId?: string): void {
    const now = this.now()
    const timestamp = new Date(now).toISOString()
    this.log({ event: 'service_error', category, timestamp, ...(requestId && { requestId }) })
    let slot = this.windows.get(category)
    if (!slot || now - slot.started >= windowMs) {
      slot = { started: now, failures: 0, lastAlert: slot?.lastAlert ?? -Infinity }
      this.windows.set(category, slot)
    }
    slot.failures++
    if (slot.failures < 3 || now - slot.lastAlert < alertIntervalMs) return
    slot.lastAlert = now
    const alert: ServiceAlert = { event: 'service_alert', category, failures: slot.failures, timestamp }
    if (!this.notify) this.log(alert)
    else void this.notify(alert).catch(() => this.log({ ...alert, deliveryFailed: true }))
  }
}

export function alertWebhook(value: string | undefined): MonitorOptions['notify'] {
  if (!value) return
  let endpoint: URL
  try {
    endpoint = new URL(value)
  } catch {
    throw new Error('ALERT_WEBHOOK_URL must be an HTTPS URL.')
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) {
    throw new Error('ALERT_WEBHOOK_URL must be an HTTPS URL without embedded credentials or a fragment.')
  }
  return async alert => {
    const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5_000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(alert) })
    void response.body?.cancel().catch(() => {})
    if (!response.ok) throw new Error('Alert delivery failed.')
  }
}
