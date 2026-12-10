/**
 * lib/field/work-date.ts — which day a field update belongs to.
 * Capability: Field team.
 *
 * STAB-07 (DLY-15): everything in the field app used "today in India".
 * A rep who checked in at 21:00 and worked past midnight found, at 00:30,
 * a new day with no check-in: they couldn't check out, and visits logged
 * after midnight attached to no attendance day.
 *
 * Rule: if the rep has an open shift (checked in, not checked out) on the
 * previous India day, that started within the last OPEN_SHIFT_HOURS hours,
 * and there is no attendance row for today yet, the work date is still
 * that previous day. Otherwise it's today.
 *
 * Plain module (no 'use server'); callers pass their own Supabase client.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { todayIST, addDays, type IsoDate } from '@/lib/dates/ist'

/** An open shift older than this is treated as a forgotten check-out. */
export const OPEN_SHIFT_HOURS = 20

export type OpenShiftRow = {
  attendance_date: string
  check_in_at: string | null
  check_out_at: string | null
}

/** Pure decision, for tests. `rows` = the rep's rows for yesterday and today. */
export function pickWorkDate(rows: OpenShiftRow[], now: Date = new Date()): IsoDate {
  const today = todayIST(now)
  const yesterday = addDays(today, -1)
  if (rows.some((r) => r.attendance_date === today)) return today
  const y = rows.find((r) => r.attendance_date === yesterday)
  if (
    y?.check_in_at &&
    !y.check_out_at &&
    now.getTime() - new Date(y.check_in_at).getTime() <= OPEN_SHIFT_HOURS * 3_600_000
  ) {
    return yesterday
  }
  return today
}

/** The work date for a rep right now (see the rule above). */
export async function workDateFor(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<IsoDate> {
  const today = todayIST(now)
  const { data } = await supabase
    .from('field_attendance')
    .select('attendance_date, check_in_at, check_out_at')
    .eq('user_id', userId)
    .is('deleted_at', null)
    .in('attendance_date', [addDays(today, -1), today])
  return pickWorkDate((data ?? []) as OpenShiftRow[], now)
}
