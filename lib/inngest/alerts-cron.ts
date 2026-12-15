// Capability: Platform (notifications) — STAB-15.
// Sends the WhatsApp alert outbox and, once working hours start, each
// person's morning summary. Every 15 minutes; the rules (hours, holidays,
// consent, caps, bundling) live in lib/alerts. /api/cron/alerts runs the
// same thing for schedulers other than Inngest.
import { inngest } from './client'
import { runAlerts } from '@/lib/alerts/sender'

export const alertsTick = inngest.createFunction(
  { id: 'alerts-tick', triggers: [{ cron: '*/15 * * * *' }], concurrency: { limit: 1 } },
  async ({ step }) => step.run('send-alerts', () => runAlerts()),
)
