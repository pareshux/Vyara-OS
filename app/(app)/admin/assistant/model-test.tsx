'use client'
// "Test models" card on Settings → Assistant (INT-009). Owner only.
// Runs the fixed question set against the chosen models, one question at a
// time (two at once), and compares how often each picked the right lookup,
// quoted amounts that really came from the lookups, and finished cleanly —
// with time and estimated cost.
import { useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, FlaskConical, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

type ModelInfo = { key: 'fast' | 'strong' | 'extra'; label: string; model: string }
type Question = { id: string; group: string; text: string; expect: string[] }
type Score = { lookup: boolean; amounts: boolean | null; unmatched: string[]; clean: boolean; pass: boolean }
type Result = {
  id: string; model: ModelInfo['key']; answer: string | null; tools: { name: string; error: string | null }[]
  score: Score; ms: number; rounds: number; cost_paise: number; error?: string
}
type Setup = { slots: Record<string, string>; models: ModelInfo[]; questions: Question[]; skipped: number; ai_ready: boolean; privacy: boolean }

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '—')

export function ModelTest() {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [loading, setLoading] = useState(false)
  const [chosen, setChosen] = useState<Set<ModelInfo['key']>>(new Set(['fast', 'strong']))
  const [results, setResults] = useState<Record<string, Result>>({})
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(0)
  const [total, setTotal] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const stop = useRef(false)

  async function load() {
    setLoading(true); setProblem(null)
    try {
      const res = await fetch('/api/assistant/eval')
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not load the test.')
      setSetup(data)
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not load the test.')
    } finally { setLoading(false) }
  }

  async function run() {
    if (!setup) return
    const jobs = setup.questions.flatMap((q) => setup.models.filter((m) => chosen.has(m.key)).map((m) => ({ q, m })))
    stop.current = false
    setResults({}); setDone(0); setTotal(jobs.length); setRunning(true); setProblem(null)
    let next = 0
    const worker = async () => {
      while (!stop.current && next < jobs.length) {
        const { q, m } = jobs[next++]
        try {
          const res = await fetch('/api/assistant/eval', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: m.key, id: q.id, slots: setup.slots }),
          })
          const data = await res.json()
          if (!res.ok) { setProblem(data.error ?? 'A test call failed.'); stop.current = true; break }
          setResults((r) => ({ ...r, [`${q.id}:${m.key}`]: data }))
        } catch {
          setProblem("Couldn't reach the server."); stop.current = true
        }
        setDone((d) => d + 1)
      }
    }
    await Promise.all([worker(), worker()])
    setRunning(false)
  }

  const models = setup?.models.filter((m) => chosen.has(m.key)) ?? []
  const summary = models.map((m) => {
    const rs = (setup?.questions ?? []).map((q) => results[`${q.id}:${m.key}`]).filter((r): r is Result => !!r)
    const withAmounts = rs.filter((r) => r.score.amounts !== null)
    const cost = rs.reduce((s, r) => s + r.cost_paise, 0)
    return {
      m, n: rs.length,
      pass: rs.filter((r) => r.score.pass).length,
      lookup: rs.filter((r) => r.score.lookup).length,
      amountsOk: withAmounts.filter((r) => r.score.amounts).length, amountsN: withAmounts.length,
      clean: rs.filter((r) => r.score.clean).length,
      secs: rs.length ? rs.reduce((s, r) => s + r.ms, 0) / rs.length / 1000 : 0,
      cost, per: rs.length ? cost / rs.length : 0,
    }
  })

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2"><FlaskConical className="size-4" /> Test models</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <p className="text-muted-foreground">
          Asks {setup ? setup.questions.length : 'about 40'} typical questions about your own data and checks each answer:
          did it use the right lookup, did every ₹ amount come from the lookups, and did it finish cleanly. Takes a few
          minutes and costs roughly ₹5–₹100 depending on the models. Nothing is saved to the questions list.
        </p>
        {!setup ? (
          <div><Button size="sm" variant="outline" onClick={load} disabled={loading}>{loading ? 'Loading…' : 'Set up the test'}</Button></div>
        ) : (
          <>
            {!setup.ai_ready && <p className="text-destructive">No AI key on the server — the test can't run.</p>}
            <p className="text-xs text-muted-foreground">
              {setup.privacy
                ? 'Privacy mode is on, so the test runs the way people use it: the AI sees placeholders instead of names and amounts.'
                : 'Privacy mode is off: the AI sees real names and amounts, as people’s questions do now.'}
            </p>
            <div className="text-xs text-muted-foreground">
              Using {setup.slots.customer ? <>customer <b>{setup.slots.customer}</b>, </> : null}
              {setup.slots.project ? <>project <b>{setup.slots.project}</b>, </> : null}
              {setup.slots.person ? <>team member <b>{setup.slots.person}</b></> : null}
              {setup.skipped > 0 && <> · {setup.skipped} question{setup.skipped === 1 ? '' : 's'} left out (no matching data yet)</>}
            </div>
            <fieldset className="flex flex-wrap gap-4" disabled={running}>
              {setup.models.map((m) => (
                <label key={m.key} className="flex items-center gap-2">
                  <input type="checkbox" className="size-4" checked={chosen.has(m.key)}
                    onChange={(e) => setChosen((c) => { const n = new Set(c); if (e.target.checked) n.add(m.key); else n.delete(m.key); return n })} />
                  {m.label}
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              {running
                ? <Button size="sm" variant="outline" onClick={() => { stop.current = true }}>Stop</Button>
                : <Button size="sm" onClick={run} disabled={!chosen.size || !setup.ai_ready}>Run the test</Button>}
              {total > 0 && <span className="text-xs text-muted-foreground tabular-nums">{done} of {total}{running ? '…' : ''}</span>}
              {problem && <span className="text-xs text-destructive">{problem}</span>}
            </div>

            {summary.some((s) => s.n > 0) && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="py-1.5 pr-3 text-left font-medium">Model</th>
                      <th className="py-1.5 px-2 text-right font-medium">Passed</th>
                      <th className="py-1.5 px-2 text-right font-medium">Right lookup</th>
                      <th className="py-1.5 px-2 text-right font-medium">Amounts from lookups</th>
                      <th className="py-1.5 px-2 text-right font-medium">Finished cleanly</th>
                      <th className="py-1.5 px-2 text-right font-medium">Avg time</th>
                      <th className="py-1.5 pl-2 text-right font-medium">Cost a question</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.map((s) => (
                      <tr key={s.m.key} className="border-b last:border-0">
                        <td className="py-1.5 pr-3">{s.m.label}</td>
                        <td className="py-1.5 px-2 text-right font-medium">{s.pass}/{s.n} · {pct(s.pass, s.n)}</td>
                        <td className="py-1.5 px-2 text-right">{pct(s.lookup, s.n)}</td>
                        <td className="py-1.5 px-2 text-right">{s.amountsN ? `${s.amountsOk}/${s.amountsN}` : '—'}</td>
                        <td className="py-1.5 px-2 text-right">{pct(s.clean, s.n)}</td>
                        <td className="py-1.5 px-2 text-right">{s.secs.toFixed(1)} s</td>
                        <td className="py-1.5 pl-2 text-right">{rupees(s.per)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-xs text-muted-foreground">Cost is an estimate at list prices and ₹85 to the dollar. Read the answers below before deciding — the checks catch wrong lookups and made-up amounts, not every wrong sentence.</p>
              </div>
            )}

            {Object.keys(results).length > 0 && (
              <ul className="flex flex-col divide-y rounded-md border">
                {setup.questions.map((q) => {
                  const rs = models.map((m) => ({ m, r: results[`${q.id}:${m.key}`] }))
                  if (!rs.some((x) => x.r)) return null
                  const isOpen = open === q.id
                  return (
                    <li key={q.id}>
                      <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/50" onClick={() => setOpen(isOpen ? null : q.id)}>
                        {isOpen ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                        <span className="flex-1">{q.text}</span>
                        {rs.map(({ m, r }) => (
                          <span key={m.key} title={m.label} className={cn('inline-flex size-5 items-center justify-center rounded-full text-xs',
                            !r ? 'bg-muted text-muted-foreground' : r.score.pass ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700')}>
                            {!r ? '·' : r.score.pass ? <Check className="size-3" /> : <X className="size-3" />}
                          </span>
                        ))}
                      </button>
                      {isOpen && (
                        <div className="grid gap-3 px-3 pb-3 md:grid-cols-2">
                          {rs.map(({ m, r }) => r && (
                            <div key={m.key} className="rounded-md border p-2">
                              <div className="mb-1 text-xs font-medium">{m.label}</div>
                              <div className="mb-1 text-xs text-muted-foreground">
                                {r.tools.length ? `Lookups: ${r.tools.map((t) => t.name + (t.error ? ' (failed)' : '')).join(', ')}` : 'No lookups'}
                                {' · '}{(r.ms / 1000).toFixed(1)} s · {rupees(r.cost_paise)}
                                {!r.score.lookup && <span className="text-rose-700"> · {q.expect.length ? 'wrong lookup' : 'should have said it doesn’t have that'}</span>}
                                {r.score.amounts === false && <span className="text-rose-700"> · amounts not in lookups: {r.score.unmatched.join(', ')}</span>}
                                {!r.score.clean && <span className="text-rose-700"> · {r.error ? `error: ${r.error}` : 'didn’t finish cleanly'}</span>}
                              </div>
                              <div className="whitespace-pre-wrap text-xs">{r.answer ?? '—'}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
