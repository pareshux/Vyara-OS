// Capability: Platform (notifications) — STAB-15.
// Runs the alert sender. Protected by CRON_SECRET (Vercel cron sends it as
// a Bearer token). Safe to call often: sends are claimed, summaries are once
// per person per day.
import { NextResponse } from 'next/server'
import { runAlerts } from '@/lib/alerts/sender'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 401 })
  }
  try {
    return NextResponse.json(await runAlerts())
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Alert run failed' }, { status: 500 })
  }
}
