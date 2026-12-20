import { Logger } from '@nestjs/common'

type ErrorCategory = 'http' | 'socket' | 'database' | 'lifecycle'

interface ServiceAlert {
  event: 'service_alert'
  category: ErrorCategory | 'retention'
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
  private retentionFailures = 0
  private retentionAlertAt = -Infinity

  constructor({ now = Date.now, log = entry => logger.error(JSON.stringify(entry)), notify }: MonitorOptions = {}) {
    this.now = now
    this.log = log
    this.notify = notify
  }

  report(category: ErrorCategory, requestId?: string): void {
    this.record(category, requestId ? { requestId } : {})
  }

  reportRoomFailure(roomId: string): void {
    this.record('lifecycle', { roomId })
  }

  private record(category: ErrorCategory, context: { requestId?: string; roomId?: string }): void {
    const now = this.now()
    const timestamp = new Date(now).toISOString()
    this.log({ event: 'service_error', category, timestamp, ...context })
    let slot = this.windows.get(category)
    if (!slot || now - slot.started >= windowMs) {
      slot = { started: now, failures: 0, lastAlert: slot?.lastAlert ?? -Infinity }
      this.windows.set(category, slot)
    }
    slot.failures++
    if (slot.failures < 3 || now - slot.lastAlert < alertIntervalMs) return
    slot.lastAlert = now
    this.sendAlert(category, slot.failures, now)
  }

  reportRetentionBacklog(overdue: boolean): void {
    this.retentionFailures = overdue ? this.retentionFailures + 1 : 0
    const now = this.now()
    if (this.retentionFailures < 3 || now - this.retentionAlertAt < alertIntervalMs) return
    this.retentionAlertAt = now
    this.sendAlert('retention', this.retentionFailures, now)
  }

  private sendAlert(category: ServiceAlert['category'], failures: number, now: number): void {
    const alert: ServiceAlert = { event: 'service_alert', category, failures, timestamp: new Date(now).toISOString() }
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
