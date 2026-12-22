'use client'
// Capability: Intelligence (assistant) — INT-009.
// The "Ask Mindbox" button on every page for owners and managers, and its panel:
// example questions, the conversation, answers with tables and record links,
// what each answer was based on, and thumbs up / down.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Sparkles, Send, ThumbsUp, ThumbsDown, RotateCcw, Loader2, ArrowUpRight, X } from 'lucide-react'
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { parseAnswer, type Inline } from '@/lib/assistant/markdown'
import { EXAMPLE_QUESTIONS } from '@/lib/assistant/settings'

type LinkChip = { label: string; href: string }
type Msg = {
  role: 'user' | 'assistant'
  content: string
  id?: string | null
  links?: LinkChip[]
  sources?: string[]
  error?: boolean
  feedback?: 1 | -1 | null
  tier?: 'fast' | 'strong'
}

function InlineText({ parts }: { parts: Inline }) {
  return <>{parts.map((p, i) => (p.bold ? <strong key={i} className="font-semibold">{p.text}</strong> : <span key={i}>{p.text}</span>))}</>
}

export function AnswerText({ text }: { text: string }) {
  const blocks = parseAnswer(text)
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {blocks.map((b, i) => {
        if (b.type === 'p') return <p key={i}><InlineText parts={b.inline} /></p>
        if (b.type === 'ul' || b.type === 'ol') {
          const List = b.type === 'ul' ? 'ul' : 'ol'
          return (
            <List key={i} className={cn('space-y-1 pl-5', b.type === 'ul' ? 'list-disc' : 'list-decimal')}>
              {b.items.map((it, j) => <li key={j}><InlineText parts={it} /></li>)}
            </List>
          )
        }
        return (
          <div key={i} className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs tabular-nums">
              <thead className="bg-muted/60">
                <tr>{b.head.map((h, j) => <th key={j} className="px-2 py-1.5 text-left font-medium"><InlineText parts={h} /></th>)}</tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j} className="border-t">
                    {r.map((c, k) => <td key={k} className="px-2 py-1.5 align-top"><InlineText parts={c} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}

function Feedback({ msg, onChange, onStronger }: { msg: Msg; onChange: (v: 1 | -1 | null) => void; onStronger?: () => void }) {
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [sent, setSent] = useState(false)
  if (!msg.id) return null
  async function send(value: 1 | -1 | null, withNote?: string) {
    const res = await fetch('/api/assistant/feedback', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: msg.id, value, note: withNote }),
    })
    if (res.ok) onChange(value)
  }
  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center gap-1 text-muted-foreground">
        <button type="button" aria-label="Helpful" aria-pressed={msg.feedback === 1}
          className={cn('rounded p-1 hover:bg-muted', msg.feedback === 1 && 'text-emerald-700')}
          onClick={() => { setAsking(false); void send(msg.feedback === 1 ? null : 1) }}>
          <ThumbsUp className="size-3.5" />
        </button>
        <button type="button" aria-label="Not right" aria-pressed={msg.feedback === -1}
          className={cn('rounded p-1 hover:bg-muted', msg.feedback === -1 && 'text-rose-700')}
          onClick={() => { if (msg.feedback === -1) { void send(null); setAsking(false) } else { void send(-1); setAsking(true); setSent(false) } }}>
          <ThumbsDown className="size-3.5" />
        </button>
        {sent && <span className="text-xs">Thanks — noted.</span>}
      </div>
      {msg.feedback === -1 && onStronger && (
        <Button size="sm" variant="outline" onClick={onStronger}>Try a more thorough answer</Button>
      )}
      {asking && (
        <div className="space-y-1.5">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was wrong? (optional)" rows={2} maxLength={500} className="text-sm" />
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => { void send(-1, note); setAsking(false); setSent(true) }}>Send</Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Skip</Button>
          </div>
        </div>
      )}
    </div>
  )
}

export function Assistant({ privacy = false, examples = EXAMPLE_QUESTIONS }: { privacy?: boolean; examples?: string[] }) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<Msg[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [messages, pending])
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 50) }, [open])

  async function ask(question: string) {
    const q = question.trim()
    if (!q || pending) return
    const history = messages.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content }))
    setMessages((m) => [...m, { role: 'user', content: q }])
    setInput('')
    setPending(true)
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, conversation_id: conversationId, history }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMessages((m) => [...m, { role: 'assistant', content: data.error ?? 'Something went wrong. Try again.', error: true }])
      } else {
        setConversationId(data.conversation_id ?? conversationId)
        setMessages((m) => [...m, { role: 'assistant', content: data.answer, id: data.id, links: data.links, sources: data.sources, feedback: null, tier: data.tier }])
      }
    } catch {
      setMessages((m) => [...m, { role: 'assistant', content: "Couldn't reach the server. Check your connection and try again.", error: true }])
    } finally {
      setPending(false)
    }
  }

  async function askStronger(i: number) {
    const q = messages[i - 1]?.role === 'user' ? messages[i - 1].content : null
    if (!q || pending) return
    const history = messages.slice(0, i - 1).filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content }))
    setMessages((m) => m.slice(0, i))
    setPending(true)
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, conversation_id: conversationId, history, strong: true }),
      })
      const data = await res.json().catch(() => ({}))
      setMessages((m) => [...m, res.ok
        ? { role: 'assistant', content: data.answer, id: data.id, links: data.links, sources: data.sources, feedback: null, tier: data.tier }
        : { role: 'assistant', content: data.error ?? 'Something went wrong. Try again.', error: true }])
    } catch {
      setMessages((m) => [...m, { role: 'assistant', content: "Couldn't reach the server. Check your connection and try again.", error: true }])
    } finally {
      setPending(false)
    }
  }

  function retry(i: number) {
    const q = messages[i - 1]?.role === 'user' ? messages[i - 1].content : null
    if (!q) return
    setMessages((m) => m.slice(0, i - 1))
    void ask(q)
  }

  function reset() {
    setMessages([]); setConversationId(null); setInput('')
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ask Mindbox"
        className="fixed bottom-20 right-4 z-40 flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-medium text-primary-foreground shadow-md hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 md:bottom-6 md:right-6"
      >
        <Sparkles className="size-4" />
        <span className="hidden sm:inline">Ask Mindbox</span>
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              <SheetTitle className="text-base">Ask Mindbox</SheetTitle>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <Button size="sm" variant="ghost" onClick={reset} disabled={pending}>
                  <RotateCcw className="size-3.5" /> New
                </Button>
              )}
              <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setOpen(false)}><X className="size-4" /></Button>
            </div>
          </div>
          <SheetDescription className="sr-only">Questions are answered from your company&apos;s records only.</SheetDescription>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {messages.length === 0 && (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Answers come only from your records — payments, what customers and vendors owe, projects and sites, leads, orders and dispatches, complaints, approvals, work past its target and the field team. Ask about one customer, site or invoice by name too. It can&apos;t change anything.
                  {privacy && <span className="mt-2 block text-xs">Privacy mode is on: the AI sees placeholders instead of names, notes and amounts, and the real values are put back here.</span>}
                </p>
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Try</p>
                  {examples.map((q) => (
                    <button key={q} type="button" onClick={() => void ask(q)}
                      className="block w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted">
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => (
              m.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground whitespace-pre-wrap">{m.content}</div>
                </div>
              ) : (
                <div key={i} className={cn('rounded-xl border px-3 py-2.5', m.error ? 'border-rose-200 bg-rose-50 text-rose-900' : 'bg-card')}>
                  {m.error ? (
                    <div className="space-y-2 text-sm">
                      <p>{m.content}</p>
                      <Button size="sm" variant="outline" onClick={() => retry(i)} disabled={pending}>Try again</Button>
                    </div>
                  ) : (
                    <>
                      <AnswerText text={m.content} />
                      {!!m.links?.length && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {m.links.map((l) => (
                            <Link key={l.href} href={l.href} onClick={() => setOpen(false)}
                              className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/50 px-2.5 py-1 text-xs hover:bg-muted">
                              <span className="truncate">{l.label}</span><ArrowUpRight className="size-3 shrink-0" />
                            </Link>
                          ))}
                        </div>
                      )}
                      {!!m.sources?.length && <p className="mt-2 text-xs text-muted-foreground">Based on: {m.sources.join(', ')}</p>}
                      <Feedback msg={m} onChange={(v) => setMessages((all) => all.map((x, j) => (j === i ? { ...x, feedback: v } : x)))}
                        onStronger={m.tier === 'fast' && !pending ? () => void askStronger(i) : undefined} />
                    </>
                  )}
                </div>
              )
            ))}

            {pending && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="size-4 animate-spin" /> Looking it up…
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); void ask(input) }}>
            <Textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(input) } }}
              placeholder={messages.length ? 'Ask a follow-up…' : 'Ask a question…'}
              rows={1}
              maxLength={1000}
              className="max-h-32 min-h-10 resize-none text-sm"
              aria-label="Your question"
            />
            <Button type="submit" size="icon" disabled={pending || !input.trim()} aria-label="Send">
              <Send className="size-4" />
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
