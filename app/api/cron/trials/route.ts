// Capability: Platform (tenancy) — PLAT-032.
// Locks trials that have run out and sends the "trial has ended" emails.
// Protected by CRON_SECRET (Vercel cron sends it as a Bearer token). Safe to
// call often: each company is handled once.
import { NextResponse } from 'next/server'
import { runTrialExpiry } from '@/lib/tenants/trials'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 401 })
  }
  try {
    return NextResponse.json(await runTrialExpiry())
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Trial run failed' }, { status: 500 })
  }
}
