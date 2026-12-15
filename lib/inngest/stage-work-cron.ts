// Capability: Revenue (projects) + Platform (notifications) — STAB-12.
// Daily overdue check for stage work. The rules live in the database
// (stab12_daily_check, migration 0089) so they're the same however it is run:
// a stage past its days allowed notifies the person responsible once; still
// overdue three days later, the project owner once. Blocked stages are left
// alone (the person said what they're waiting for).
import { inngest } from './client'
import { createClient } from '@supabase/supabase-js'

export const stageWorkDailyCheck = inngest.createFunction(
  { id: 'stage-work-daily-check', triggers: [{ cron: '0 4 * * *' }] }, // 09:30 IST
  async ({ step }) => {
    return step.run('check-overdue-stages', async () => {
      const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
      const { data, error } = await supabase.rpc('stab12_daily_check')
      if (error) throw new Error(`stage-work-daily-check: ${error.message}`)
      return { notified: data as number }
    })
  },
)
