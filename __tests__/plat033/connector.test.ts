import { beforeAll, describe, expect, it } from 'vitest'
import { pkceMatches, redirectAllowed, sign, verify } from '@/lib/connector/token'
import { addLead, checkCompanies, listLeads, recordOutreach, updateOutreach } from '@/lib/connector/leads'
import { connectorMember } from '@/lib/connector/access'
import { handleMessage } from '@/lib/connector/mcp'
import { createHash } from 'node:crypto'

beforeAll(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key' })

type Row = Record<string, unknown>
/** A tiny stand-in for the database that, like the service key, has no row security. */
function fakeDb(tables: Record<string, Row[]>) {
  let n = 100
  return {
    tables,
    from(name: string) {
      const filters: ((r: Row) => boolean)[] = []
      let op: 'select' | 'insert' | 'update' = 'select'
      let payload: Row = {}
      let window: [number, number] | null = null
      const run = () => {
        tables[name] ??= []
        if (op === 'insert') {
          const row = { id: `id${++n}`, lead_number: `LD-${n}`, deleted_at: null, next_follow_up_on: null, ...payload }
          tables[name].push(row); return [row]
        }
        let rows = tables[name].filter((r) => filters.every((f) => f(r)))
        if (op === 'update') rows.forEach((r) => Object.assign(r, payload))
        if (window) rows = rows.slice(window[0], window[1] + 1)
        return rows
      }
      const q = {
        select: () => q, order: () => q,
        insert: (p: Row) => { op = 'insert'; payload = p; return q },
        update: (p: Row) => { op = 'update'; payload = p; return q },
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
        is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q },
        in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q },
        range: (a: number, b: number) => { window = [a, b]; return q },
        single: async () => ({ data: run()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown) => res({ data: run(), error: null }),
      }
      return q
    },
  }
}

const me = { userId: 'u1', tenantId: 'A', companyName: 'Outreach', version: 1 }
const seed = () => fakeDb({
  tenant: [{ id: 'A', name: 'Outreach', settings: { connector: { enabled: true, version: 1 } } }, { id: 'B', name: 'Customer', settings: {} }],
  user_profile: [{ id: 'u1', tenant_id: 'A', role: 'admin', is_active: true }, { id: 'u2', tenant_id: 'B', role: 'admin', is_active: true }, { id: 'u3', tenant_id: 'A', role: 'sales_engineer', is_active: true }],
  lead_source: [{ id: 's1', tenant_id: 'A', code: 'biz_mindboxos', label: 'MindboxOS' }],
  lead_stage: [{ id: 'new', tenant_id: null, stage_key: 'new' }, { id: 'con', tenant_id: null, stage_key: 'contacted' }],
  lead: [
    { id: 'l1', tenant_id: 'A', lead_number: 'LD-1', title: 'Cool Air Pvt Ltd · MindboxOS', source_id: 's1', current_stage_id: 'new', contact_email_raw: 'info@coolair.in', contact_phone_raw: '+91 98250 00001', notes: 'Outreach: Email: not sent · WhatsApp: sent · Call: due\nBusiness: MindboxOS', next_follow_up_on: '2027-01-02', deleted_at: null },
    { id: 'x1', tenant_id: 'B', lead_number: 'LD-9', title: 'Secret Customer', source_id: null, current_stage_id: 'new', contact_email_raw: 'boss@secret.com', contact_phone_raw: '9999999999', notes: 'private', next_follow_up_on: '2027-01-01', deleted_at: null },
  ],
})
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = (d: ReturnType<typeof fakeDb>) => d as any

describe('tokens', () => {
  it('rejects tampering, the wrong type and expiry', () => {
    const t = sign('access', { uid: 'u1' }, 60)
    expect(verify(t, 'access')?.uid).toBe('u1')
    expect(verify(t, 'refresh')).toBeNull()
    expect(verify(t.slice(0, -2) + 'xx', 'access')).toBeNull()
    const forged = Buffer.from(JSON.stringify({ t: 'access', uid: 'u2' })).toString('base64url') + '.' + t.split('.')[1]
    expect(verify(forged, 'access')).toBeNull()
    expect(verify(sign('access', {}, -1), 'access')).toBeNull()
  })
  it('allows only Claude and this computer', () => {
    expect(redirectAllowed('https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(redirectAllowed('http://localhost:5555/callback')).toBe(true)
    for (const bad of ['https://evil.com/api/mcp/auth_callback', 'https://claude.ai.evil.com/api/mcp/auth_callback', 'http://localhost.evil.com/x', 'javascript:alert(1)']) expect(redirectAllowed(bad)).toBe(false)
    expect(pkceMatches('abc', createHash('sha256').update('abc').digest('base64url'))).toBe(true)
  })
})

describe('who may connect', () => {
  it('only an owner of a switched-on company', async () => {
    const d = seed()
    expect((await connectorMember(db(d), 'u1'))?.tenantId).toBe('A')
    expect(await connectorMember(db(d), 'u2')).toBeNull()
    expect(await connectorMember(db(d), 'u3')).toBeNull()
    d.tables.user_profile[0].is_active = false
    expect(await connectorMember(db(d), 'u1')).toBeNull()
  })
})

describe('lead tools', () => {
  it("never reach another company's leads", async () => {
    const d = seed()
    const listed = await listLeads(db(d), me, { due_by: '2027-12-31' })
    expect(listed.total).toBe(1)
    expect((await checkCompanies(db(d), me, { companies: [{ email: 'boss@secret.com' }, { phone: '9999999999' }] })).map((r) => r.result)).toEqual(['new', 'new'])
    expect((await recordOutreach(db(d), me, { lead_id: 'LD-9', channel: 'email', outcome: 'sent' })).recorded).toBe(false)
    expect(d.tables.lead[1].notes).toBe('private')
  })
  it('does not add a company twice', async () => {
    const d = seed()
    for (const q of [{ email: 'INFO@coolair.in' }, { phone: '098250-00001' }, { website: 'https://www.coolair.in/about' }, { email: 'sales@coolair.in' }]) {
      expect((await addLead(db(d), me, { business: 'MindboxOS', company: 'Other name', ...q })).added).toBe(false)
    }
    expect((await addLead(db(d), me, { business: 'MindboxOS', company: 'Cool Air' })).added).toBe(false)
    const added = await addLead(db(d), me, { business: 'mindboxos', company: 'New Co', email: 'a@gmail.com', notes: 'Outreach: fake' })
    expect(added.added).toBe(true)
    expect((await addLead(db(d), me, { business: 'MindboxOS', company: 'Another', email: 'b@gmail.com' })).added).toBe(true)
    expect(d.tables.lead.at(-2)!.tenant_id).toBe('A')
    expect(String(d.tables.lead.at(-2)!.notes)).toContain('Note: fake')
    await expect(addLead(db(d), me, { business: 'Nope', company: 'Z' })).rejects.toThrow('Unknown business')
  })
  it('records a send once, sets the date, and stops at do-not-contact', async () => {
    const d = seed()
    const args = { email: 'info@coolair.in', channel: 'email' as const, outcome: 'sent' as const, date: '2027-01-02', follow_up_on: '2027-01-04', reference: 'm1' }
    expect((await recordOutreach(db(d), me, args)).recorded).toBe(true)
    expect((await recordOutreach(db(d), me, args)).recorded).toBe(false)
    const l = d.tables.lead[0]
    expect(String(l.notes).split('\n')[0]).toBe('Outreach: Email: sent 2 Jan · WhatsApp: sent · Call: due')
    expect(l.current_stage_id).toBe('con')
    expect(l.next_follow_up_on).toBe('2027-01-04')
    await recordOutreach(db(d), me, { lead_id: 'LD-1', channel: 'whatsapp', outcome: 'do_not_contact', date: '2027-01-03' })
    expect(l.next_follow_up_on).toBeNull()
    const after = await recordOutreach(db(d), me, { lead_id: 'LD-1', channel: 'email', outcome: 'sent', follow_up_on: '2027-01-09' }) as { warning?: string }
    expect(after.warning).toContain('DO NOT CONTACT')
    expect(l.next_follow_up_on).toBeNull()
    expect(String(l.notes).split('\n')[0]).toContain('DO NOT CONTACT')
  })
  it('keeps other note lines and rejects bad input', async () => {
    expect(updateOutreach('hello', 'call', 'done', '2027-01-02').notes).toBe('Outreach: Email: not sent · WhatsApp: not recorded · Call: done 2 Jan\nhello')
    await expect(recordOutreach(db(seed()), me, { lead_id: 'LD-1', channel: 'email', outcome: 'sent', date: '2027-02-31' })).rejects.toThrow('date')
  })
})

describe('protocol', () => {
  it('lists four tools and reports tool errors', async () => {
    const d = db(seed())
    const list = await handleMessage(d, me, { id: 1, method: 'tools/list' }) as { result: { tools: { name: string }[] } }
    expect(list.result.tools.map((t) => t.name)).toEqual(['check_companies', 'add_lead', 'record_outreach', 'list_leads'])
    expect(await handleMessage(d, me, { method: 'notifications/initialized' })).toBeNull()
    const bad = await handleMessage(d, me, { id: 2, method: 'tools/call', params: { name: 'add_lead', arguments: {} } }) as { result: { isError: boolean } }
    expect(bad.result.isError).toBe(true)
  })
})
