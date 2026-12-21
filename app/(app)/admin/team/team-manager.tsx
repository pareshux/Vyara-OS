'use client'

import { createContext, useContext, useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  Plus, MoreHorizontal, Copy, Search, Mail, UserX, RotateCcw, Pencil, Link2, ArrowUp, ArrowDown, Archive, Trash2, Loader2, AlertTriangle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { MENU_PAGES, ROLE_LABEL, ALWAYS_VISIBLE, STANDARD_DEPARTMENTS, type MenuArea } from '@/lib/team/menu'
import {
  inviteStaff, getStaffSetupLink, correctInviteEmail, updateMember, getHoldings, deactivateMember, cancelInvite,
  reactivateMember, createDepartment, updateDepartment, deleteDepartment, addStandardDepartments,
  type TeamMember, type Department, type Holdings, type HandoverPlan,
} from '@/lib/actions/team'

type Me = { id: string; role: string }
const NONE = '__none'
const STATUS_TONE: Record<TeamMember['status'], string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  invited: 'bg-amber-50 text-amber-700 border-amber-200',
  deactivated: 'bg-muted text-muted-foreground border-border',
}
const STATUS_LABEL: Record<TeamMember['status'], string> = { active: 'Active', invited: 'Invited', deactivated: 'Deactivated' }

// PLAT-031: menu pages the company's products bring (null = all). The
// department menu editor offers only these, plus Settings.
const ProductPages = createContext<string[] | null>(null)

export function TeamManager({ me, members, departments, productPages = null }: { me: Me; members: TeamMember[]; departments: Department[]; productPages?: string[] | null }) {
  const isOwner = me.role === 'admin'
  return (
    <Tabs defaultValue="people">
      <TabsList>
        <TabsTrigger value="people">People <span className="ml-1 tabular-nums text-muted-foreground">{members.filter((m) => m.is_active).length}</span></TabsTrigger>
        <TabsTrigger value="departments">Departments <span className="ml-1 tabular-nums text-muted-foreground">{departments.filter((d) => d.is_active).length}</span></TabsTrigger>
      </TabsList>
      <TabsContent value="people" className="mt-4">
        <People me={me} members={members} departments={departments} />
      </TabsContent>
      <TabsContent value="departments" className="mt-4">
        <ProductPages.Provider value={productPages}><Departments isOwner={isOwner} departments={departments} /></ProductPages.Provider>
      </TabsContent>
    </Tabs>
  )
}

// ─── People ───────────────────────────────────────────────────────────────

function People({ me, members, departments }: { me: Me; members: TeamMember[]; departments: Department[] }) {
  const isOwner = me.role === 'admin'
  const [status, setStatus] = useState<'current' | TeamMember['status'] | 'all'>('current')
  const [dept, setDept] = useState<string>('all')
  const [q, setQ] = useState('')
  const [inviting, setInviting] = useState(false)
  const [editing, setEditing] = useState<TeamMember | null>(null)
  const [fixing, setFixing] = useState<TeamMember | null>(null)
  const [leaving, setLeaving] = useState<TeamMember | null>(null)
  const [shareLink, setShareLink] = useState<{ name: string; link: string } | null>(null)
  const [busy, start] = useTransition()
  const router = useRouter()
  const deptName = (k: string | null) => (k ? departments.find((d) => d.key === k)?.name ?? k : null)

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return members.filter((m) =>
      (status === 'all' || (status === 'current' ? m.status !== 'deactivated' : m.status === status))
      && (dept === 'all' || (dept === NONE ? !m.department : m.department === dept))
      && (!s || m.full_name.toLowerCase().includes(s) || (m.email ?? '').toLowerCase().includes(s) || (m.job_title ?? '').toLowerCase().includes(s)))
  }, [members, status, dept, q])

  const counts = {
    current: members.filter((m) => m.status !== 'deactivated').length,
    invited: members.filter((m) => m.status === 'invited').length,
    deactivated: members.filter((m) => m.status === 'deactivated').length,
  }

  function run<T>(fn: () => Promise<T | { error: string }>, ok: (r: T) => void) {
    start(async () => {
      const r = await fn()
      if (r && typeof r === 'object' && 'error' in r) { toast.error((r as { error: string }).error); return }
      ok(r as T)
      router.refresh()
    })
  }

  const canManage = (m: TeamMember) => isOwner || m.role === 'sales_engineer'

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, title" className="h-8 w-56 pl-8" />
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
          <SelectTrigger className="h-8 w-40" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="current">Current ({counts.current})</SelectItem>
            <SelectItem value="active">Signed in</SelectItem>
            <SelectItem value="invited">Invited ({counts.invited})</SelectItem>
            <SelectItem value="deactivated">Deactivated ({counts.deactivated})</SelectItem>
            <SelectItem value="all">Everyone</SelectItem>
          </SelectContent>
        </Select>
        <Select value={dept} onValueChange={setDept}>
          <SelectTrigger className="h-8 w-44" aria-label="Filter by department"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All departments</SelectItem>
            {departments.map((d) => <SelectItem key={d.key} value={d.key}>{d.name}{d.is_active ? '' : ' (retired)'}</SelectItem>)}
            <SelectItem value={NONE}>No department</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex-1" />
        <Button size="sm" onClick={() => setInviting(true)}><Plus className="size-3.5" /> Invite</Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground text-center">
              {members.length <= 1 ? 'Only you so far. Invite your team to get started.' : 'Nobody matches these filters.'}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{m.full_name}</span>
                      {m.id === me.id && <span className="text-xs text-muted-foreground">(you)</span>}
                      <Badge variant="outline" className={STATUS_TONE[m.status]}>{STATUS_LABEL[m.status]}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {[m.email, m.job_title, m.territory, m.reports_to ? `reports to ${members.find((x) => x.id === m.reports_to)?.full_name ?? '—'}` : null].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div className="hidden sm:block w-28 text-sm">{ROLE_LABEL[m.role] ?? m.role}</div>
                  <div className="hidden md:block w-36 text-sm text-muted-foreground truncate">{deptName(m.department) ?? '—'}</div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${m.full_name}`} disabled={busy || !canManage(m)}>
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      {m.status !== 'deactivated' && (
                        <DropdownMenuItem onClick={() => setEditing(m)}><Pencil className="mr-1.5 size-3.5" /> Edit</DropdownMenuItem>
                      )}
                      {m.status === 'invited' && (
                        <>
                          <DropdownMenuItem onClick={() => run(() => getStaffSetupLink(m.id), (r: { link: string }) => setShareLink({ name: m.full_name, link: r.link }))}>
                            <Link2 className="mr-1.5 size-3.5" /> Get setup link
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setFixing(m)}><Mail className="mr-1.5 size-3.5" /> Fix email</DropdownMenuItem>
                        </>
                      )}
                      {isOwner && m.id !== me.id && m.status !== 'deactivated' && (
                        <>
                          <DropdownMenuSeparator />
                          {m.status === 'invited' ? (
                            <DropdownMenuItem className="text-destructive" onClick={() => {
                              if (confirm(`Cancel ${m.full_name}'s invite? Their link will stop working.`)) {
                                run(() => cancelInvite(m.id), () => toast.success('Invite cancelled'))
                              }
                            }}><UserX className="mr-1.5 size-3.5" /> Cancel invite</DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem className="text-destructive" onClick={() => setLeaving(m)}>
                              <UserX className="mr-1.5 size-3.5" /> Deactivate…
                            </DropdownMenuItem>
                          )}
                        </>
                      )}
                      {isOwner && m.status === 'deactivated' && (
                        <DropdownMenuItem onClick={() => run(() => reactivateMember(m.id), () => toast.success(`${m.full_name} can sign in again. Their earlier work stays where it was handed over.`))}>
                          <RotateCcw className="mr-1.5 size-3.5" /> Reactivate
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {inviting && (
        <InviteDialog isOwner={isOwner} departments={departments} onClose={() => setInviting(false)}
          onDone={(name, r) => {
            setInviting(false)
            if (r.setup_link) setShareLink({ name, link: r.setup_link })
            else toast.success(`Invite sent to ${name}`)
            router.refresh()
          }} />
      )}
      {editing && (
        <EditDialog m={editing} isOwner={isOwner} departments={departments} people={members} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); toast.success('Saved'); router.refresh() }} />
      )}
      {fixing && (
        <FixEmailDialog m={fixing} onClose={() => setFixing(null)}
          onDone={(link) => { const n = fixing.full_name; setFixing(null); setShareLink({ name: n, link }); router.refresh() }} />
      )}
      {leaving && (
        <HandoverDialog m={leaving} members={members.filter((x) => x.is_active && x.id !== leaving.id)} onClose={() => setLeaving(null)}
          onDone={(moved) => {
            const n = leaving.full_name
            setLeaving(null)
            const total = Object.values(moved).reduce((a, b) => a + b, 0)
            toast.success(`${n} deactivated${total ? ` — ${total} item${total === 1 ? '' : 's'} handed over` : ''}`)
            router.refresh()
          }} />
      )}
      {shareLink && <ShareLinkDialog name={shareLink.name} link={shareLink.link} onClose={() => setShareLink(null)} />}
    </div>
  )
}

function DeptSelect({ value, onChange, departments, id }: { value: string | null; onChange: (v: string | null) => void; departments: Department[]; id?: string }) {
  const active = departments.filter((d) => d.is_active || d.key === value)
  return (
    <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
      <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>No department (sees the whole menu)</SelectItem>
        {active.map((d) => <SelectItem key={d.key} value={d.key}>{d.name}{d.is_active ? '' : ' (retired)'}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

function RoleSelect({ value, onChange, isOwner, id }: { value: string; onChange: (v: 'admin' | 'manager' | 'sales_engineer') => void; isOwner: boolean; id?: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as 'admin' | 'manager' | 'sales_engineer')} disabled={!isOwner}>
      <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="sales_engineer">Team member</SelectItem>
        {isOwner && <SelectItem value="manager">Manager</SelectItem>}
        {isOwner && <SelectItem value="admin">Owner</SelectItem>}
      </SelectContent>
    </Select>
  )
}

const ROLE_HELP: Record<string, string> = {
  sales_engineer: 'Works their own leads, projects, visits and stages.',
  manager: 'Sees the team’s work, approves, reassigns, invites team members.',
  admin: 'Everything, including settings, roles and deactivating people.',
}

function InviteDialog({ isOwner, departments, onClose, onDone }: {
  isOwner: boolean; departments: Department[]; onClose: () => void
  onDone: (name: string, r: { email_sent: boolean; setup_link?: string }) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'manager' | 'sales_engineer'>('sales_engineer')
  const [dept, setDept] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [busy, start] = useTransition()
  const [err, setErr] = useState<string | null>(null)
  function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    start(async () => {
      const r = await inviteStaff({ email, full_name: name, role, department: dept, job_title: title })
      if ('error' in r) { setErr(r.error); return }
      onDone(name.trim(), r)
    })
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Invite someone</DialogTitle>
            <DialogDescription>They get an email to set a password. If email can&apos;t be sent, you get a link to share instead.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5"><Label htmlFor="iv-name">Name</Label><Input id="iv-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></div>
          <div className="grid gap-1.5"><Label htmlFor="iv-email">Email</Label><Input id="iv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label htmlFor="iv-role">Role</Label><RoleSelect id="iv-role" value={role} onChange={setRole} isOwner={isOwner} /></div>
            <div className="grid gap-1.5"><Label htmlFor="iv-dept">Department</Label><DeptSelect id="iv-dept" value={dept} onChange={setDept} departments={departments} /></div>
          </div>
          <p className="text-xs text-muted-foreground -mt-1">{ROLE_HELP[role]}{!isOwner && ' Managers invite team members; an owner adds managers and owners.'}</p>
          <div className="grid gap-1.5"><Label htmlFor="iv-title">Job title <span className="text-muted-foreground font-normal">(optional)</span></Label><Input id="iv-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Site engineer" /></div>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />} Send invite</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditDialog({ m, isOwner, departments, people, onClose, onSaved }: {
  m: TeamMember; isOwner: boolean; departments: Department[]; people: TeamMember[]; onClose: () => void; onSaved: () => void
}) {
  const [reportsTo, setReportsTo] = useState<string | null>(m.reports_to)
  const [name, setName] = useState(m.full_name)
  const [role, setRole] = useState(m.role)
  const [dept, setDept] = useState<string | null>(m.department)
  const [title, setTitle] = useState(m.job_title ?? '')
  const [territory, setTerritory] = useState(m.territory ?? '')
  const [busy, start] = useTransition()
  const [err, setErr] = useState<string | null>(null)
  function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    start(async () => {
      const r = await updateMember(m.id, { full_name: name, role, department: dept, job_title: title, territory,
        ...(isOwner ? { reports_to: reportsTo } : {}) })
      if ('error' in r) { setErr(r.error); return }
      onSaved()
    })
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Edit {m.full_name}</DialogTitle>
            <DialogDescription>{m.email}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5"><Label htmlFor="ed-name">Name</Label><Input id="ed-name" value={name} onChange={(e) => setName(e.target.value)} required /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label htmlFor="ed-role">Role</Label><RoleSelect id="ed-role" value={role} onChange={setRole} isOwner={isOwner} /></div>
            <div className="grid gap-1.5"><Label htmlFor="ed-dept">Department</Label><DeptSelect id="ed-dept" value={dept} onChange={setDept} departments={departments} /></div>
          </div>
          {role !== m.role && <p className="text-xs text-muted-foreground -mt-1">{ROLE_HELP[role]} They&apos;ll be signed out to pick up the change.</p>}
          {dept !== m.department && m.department && <p className="text-xs text-muted-foreground -mt-1">Stages they&apos;ve already taken stay with them; new department stages go to their new department.</p>}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label htmlFor="ed-title">Job title</Label><Input id="ed-title" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="ed-terr">Territory</Label><Input id="ed-terr" value={territory} onChange={(e) => setTerritory(e.target.value)} /></div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ed-reports">Reports to</Label>
            <Select value={reportsTo ?? NONE} onValueChange={(v) => setReportsTo(v === NONE ? null : v)} disabled={!isOwner}>
              <SelectTrigger id="ed-reports" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not set</SelectItem>
                {people.filter((p) => p.is_active && p.id !== m.id).map((p) => <SelectItem key={p.id} value={p.id}>{p.full_name}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              When something they hold is past its target, this person is told next.
              {' '}{isOwner ? 'Not set: the project owner for stages, the service manager for complaints, then the owner.' : 'Only the owner can change this.'}
            </p>
          </div>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />} Save changes</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FixEmailDialog({ m, onClose, onDone }: { m: TeamMember; onClose: () => void; onDone: (link: string) => void }) {
  const [email, setEmail] = useState(m.email ?? '')
  const [busy, start] = useTransition()
  const [err, setErr] = useState<string | null>(null)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={(e) => { e.preventDefault(); setErr(null); start(async () => {
          const r = await correctInviteEmail(m.id, email)
          if ('error' in r) { setErr(r.error); return }
          onDone(r.link)
        }) }} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Fix {m.full_name}&apos;s email</DialogTitle>
            <DialogDescription>Only while the invite hasn&apos;t been used. The old link stops working; you get a new one to share.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5"><Label htmlFor="fx-email">Correct email</Label><Input id="fx-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></div>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />} Change email</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ShareLinkDialog({ name, link, onClose }: { name: string; link: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Setup link for {name}</DialogTitle>
          <DialogDescription>Share it with {name} (WhatsApp is fine). It works once, until they set a password. Any earlier link stops working.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button type="button" variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(link); toast.success('Link copied') } catch { toast.error('Select the link and copy it') }
          }}><Copy className="size-3.5" /> Copy</Button>
        </div>
        <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Handover ─────────────────────────────────────────────────────────────

type Kind = Exclude<keyof HandoverPlan, 'stage_work'>
const KINDS: { key: Kind | 'stage_work'; label: string; count: (h: Holdings) => number }[] = [
  { key: 'projects', label: 'Projects they own', count: (h) => h.projects },
  { key: 'stage_work', label: 'Project stages they’re responsible for', count: (h) => h.stage_work },
  { key: 'tasks', label: 'Open tasks', count: (h) => h.tasks },
  { key: 'leads', label: 'Open leads', count: (h) => h.leads },
  { key: 'orders', label: 'Open orders', count: (h) => h.orders },
  { key: 'dispatches', label: 'Dispatches on the road', count: (h) => h.dispatches },
  { key: 'complaints', label: 'Open complaints', count: (h) => h.complaints },
]
const LEAVE = '__leave'
const OWNERS = 'project_owner'

function HandoverDialog({ m, members, onClose, onDone }: {
  m: TeamMember; members: TeamMember[]; onClose: () => void; onDone: (moved: Record<string, number>) => void
}) {
  const [h, setH] = useState<Holdings | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [everyone, setEveryone] = useState<string>(LEAVE)
  const [perKind, setPerKind] = useState(false)
  const [plan, setPlan] = useState<Record<string, string>>({})
  const [busy, start] = useTransition()
  const [err, setErr] = useState<string | null>(null)
  const people = members.filter((x) => x.status !== 'deactivated')

  useEffect(() => {
    let live = true
    getHoldings(m.id).then((r) => {
      if (!live) return
      if ('error' in r) setLoadErr(r.error)
      else setH(r.holdings)
    })
    return () => { live = false }
  }, [m.id])

  const held = h ? KINDS.filter((k) => k.count(h) > 0) : []
  const choice = (k: string) => (perKind ? plan[k] ?? LEAVE : everyone)
  const leftBehind = held.filter((k) => choice(k.key) === LEAVE)

  function submit() {
    setErr(null)
    const p: HandoverPlan = {}
    for (const k of held) {
      const v = choice(k.key)
      if (v !== LEAVE) (p as Record<string, string>)[k.key] = v
    }
    start(async () => {
      const r = await deactivateMember(m.id, p)
      if ('error' in r) { setErr(r.error); return }
      onDone(r.moved)
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Deactivate {m.full_name}</DialogTitle>
          <DialogDescription>They&apos;re signed out at once and can&apos;t sign in again. Their history stays. Hand their open work to someone first.</DialogDescription>
        </DialogHeader>

        {!h && !loadErr && <div className="flex items-center gap-2 text-sm text-muted-foreground py-4"><Loader2 className="size-4 animate-spin" /> Checking their open work…</div>}
        {loadErr && <p className="text-sm text-destructive">{loadErr}</p>}

        {h && (
          <div className="flex flex-col gap-3 text-sm">
            {held.length === 0 ? (
              <p className="text-muted-foreground">{m.full_name} has no open projects, stages, tasks, leads, orders, dispatches or complaints.</p>
            ) : (
              <>
                {!perKind && (
                  <div className="grid gap-1.5">
                    <Label>Give everything to</Label>
                    <Select value={everyone} onValueChange={setEveryone}>
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={LEAVE}>Nobody yet — leave it with them</SelectItem>
                        {people.map((p) => <SelectItem key={p.id} value={p.id}>{p.full_name} · {ROLE_LABEL[p.role]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <ul className="text-xs text-muted-foreground list-disc pl-4">
                      {held.map((k) => <li key={k.key}>{k.label}: <span className="tabular-nums">{k.count(h)}</span></li>)}
                    </ul>
                  </div>
                )}
                {perKind && (
                  <div className="flex flex-col gap-2">
                    {held.map((k) => (
                      <div key={k.key} className="grid grid-cols-[1fr_12rem] items-center gap-2">
                        <span>{k.label} <span className="tabular-nums text-muted-foreground">({k.count(h)})</span></span>
                        <Select value={plan[k.key] ?? LEAVE} onValueChange={(v) => setPlan({ ...plan, [k.key]: v })}>
                          <SelectTrigger className="w-full h-8"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={LEAVE}>Leave with them</SelectItem>
                            {k.key === 'stage_work' && <SelectItem value={OWNERS}>Each project&apos;s owner</SelectItem>}
                            {people.map((p) => <SelectItem key={p.id} value={p.id}>{p.full_name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </div>
                )}
                <button type="button" className="self-start text-xs text-primary hover:underline" onClick={() => setPerKind(!perKind)}>
                  {perKind ? 'Give everything to one person' : 'Choose a person for each kind'}
                </button>
                {leftBehind.length > 0 && (
                  <p className="text-xs text-amber-700 flex gap-1.5"><AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
                    Left with {m.full_name}: {leftBehind.map((k) => k.label.toLowerCase()).join(', ')}.
                    {leftBehind.some((k) => k.key === 'stage_work') ? ' Their stages show under Needs attention on My stages.' : ''} You can reassign these later from each record.
                  </p>
                )}
              </>
            )}
            {(h.helping > 0 || h.vehicles > 0 || h.warehouses > 0) && (
              <p className="text-xs text-muted-foreground">
                Also: {[h.helping > 0 && `they stop helping on ${h.helping} stage${h.helping === 1 ? '' : 's'}`,
                  h.vehicles > 0 && `${h.vehicles} vehicle${h.vehicles === 1 ? '' : 's'} unassigned`,
                  h.warehouses > 0 && `${h.warehouses} warehouse${h.warehouses === 1 ? '' : 's'} left without a manager`].filter(Boolean).join('; ')}.
              </p>
            )}
            {(h.stage_defaults.length > 0 || h.approval_rules.length > 0) && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 flex flex-col gap-1">
                {h.stage_defaults.length > 0 && (
                  <span>New projects arriving at <b>{h.stage_defaults.join(', ')}</b> go to {m.full_name} by default — they&apos;ll go to the project owner until you <Link href="/admin/pipelines" className="underline">choose someone else</Link>.</span>
                )}
                {h.approval_rules.length > 0 && (
                  <span>{m.full_name} is a named approver in: <b>{h.approval_rules.join(', ')}</b>. Change those approval rules so requests don&apos;t wait on them.</span>
                )}
              </div>
            )}
            {err && <p className="text-sm text-destructive">{err}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={!h || busy} onClick={submit}>
            {busy && <Loader2 className="size-3.5 animate-spin" />} Deactivate {m.full_name.split(' ')[0]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Departments ─────────────────────────────────────────────────────────

const AREAS: MenuArea[] = ['Relationship', 'Revenue', 'Delivery', 'Field', 'Customer success', 'Finance', 'Other']

function menuSummary(menu: string[] | null, allowed: string[] | null): string {
  if (menu === null) return 'Whole menu'
  const shown = MENU_PAGES.filter((p) => menu.includes(p.href) && (!allowed || p.href === '/admin' || allowed.includes(p.href)))
  if (shown.length === 0) return 'Only their own work'
  return shown.map((p) => p.label).join(', ')
}

function Departments({ isOwner, departments }: { isOwner: boolean; departments: Department[] }) {
  const allowed = useContext(ProductPages)
  const router = useRouter()
  const [busy, start] = useTransition()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Department | null>(null)
  const [name, setName] = useState('')
  const missingStandard = STANDARD_DEPARTMENTS.filter((s) => !departments.some((d) => d.key === s.key)).length

  function run(fn: () => Promise<unknown>, ok: string) {
    start(async () => {
      const r = await fn() as { error?: string }
      if (r && r.error) { toast.error(r.error); return }
      toast.success(ok)
      router.refresh()
    })
  }

  const active = departments.filter((d) => d.is_active)
  const retired = departments.filter((d) => !d.is_active)

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Each department sees its own menu. Owners and people with no department see everything; everyone sees their own dashboard, stages, expenses and tasks.
        The menu only hides links — what someone can open or change is still decided by their role.
      </p>
      {isOwner && (
        <div className="flex flex-wrap gap-2">
          {adding ? (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await createDepartment({ name, menu: [] }); if (!('error' in r)) { setName(''); setAdding(false) } return r }, 'Department added') }}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Department name" className="h-8 w-56" autoFocus />
              <Button size="sm" type="submit" disabled={busy || name.trim().length < 2}>Add</Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
            </form>
          ) : (
            <Button size="sm" onClick={() => setAdding(true)}><Plus className="size-3.5" /> Add department</Button>
          )}
          {missingStandard > 0 && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run(addStandardDepartments, 'Standard departments added')}>
              {departments.length === 0 ? 'Add the standard six' : `Add ${missingStandard} standard department${missingStandard === 1 ? '' : 's'}`}
            </Button>
          )}
        </div>
      )}

      <Card>
        <CardContent className="p-0">
          {departments.length === 0 ? (
            <p className="p-6 text-sm text-center text-muted-foreground">
              No departments yet. {isOwner ? 'Add your own, or the standard six (Management, Projects, Field sales, Procurement, Accounts, Service) and change them.' : 'An owner sets them up.'}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {[...active, ...retired].map((d, i) => (
                <li key={d.id} className="flex items-start gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={d.is_active ? 'font-medium text-sm' : 'text-sm text-muted-foreground line-through'}>{d.name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{d.people} {d.people === 1 ? 'person' : 'people'}</span>
                      {!d.is_active && <Badge variant="outline">Retired</Badge>}
                      {d.can_bill && <Badge variant="outline" className="text-[10px]">Billing</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-2">{menuSummary(d.menu, allowed)}</p>
                  </div>
                  {isOwner && (
                    <div className="flex items-center gap-0.5">
                      {d.is_active && (
                        <>
                          <Button size="icon-xs" variant="ghost" aria-label="Move up" disabled={busy || i === 0}
                            onClick={() => run(() => swap(active, i, -1), 'Moved')}><ArrowUp /></Button>
                          <Button size="icon-xs" variant="ghost" aria-label="Move down" disabled={busy || i === active.length - 1}
                            onClick={() => run(() => swap(active, i, 1), 'Moved')}><ArrowDown /></Button>
                          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setEditing(d)}><Pencil /> Edit</Button>
                          <Button size="icon-xs" variant="ghost" aria-label="Retire" disabled={busy}
                            onClick={() => run(() => updateDepartment(d.id, { is_active: false }), `${d.name} retired`)}><Archive /></Button>
                        </>
                      )}
                      {!d.is_active && (
                        <Button size="xs" variant="ghost" disabled={busy}
                          onClick={() => run(() => updateDepartment(d.id, { is_active: true }), `${d.name} is back`)}><RotateCcw /> Bring back</Button>
                      )}
                      {d.people === 0 && (
                        <Button size="icon-xs" variant="ghost" aria-label="Delete" disabled={busy}
                          onClick={() => { if (confirm(`Delete ${d.name}?`)) run(() => deleteDepartment(d.id), `${d.name} deleted`) }}><Trash2 /></Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {retired.some((d) => d.people > 0) && (
        <p className="text-xs text-muted-foreground">People still in a retired department keep their place but see the whole menu until you move them.</p>
      )}
      {editing && <DepartmentDialog d={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast.success('Saved'); router.refresh() }} />}
    </div>
  )
}

async function swap(list: Department[], i: number, dir: -1 | 1) {
  const a = list[i], b = list[i + dir]
  if (!a || !b) return {}
  const ao = a.sort_order === b.sort_order ? a.sort_order + dir : b.sort_order
  const r1 = await updateDepartment(a.id, { sort_order: ao })
  if ('error' in r1) return r1
  return updateDepartment(b.id, { sort_order: a.sort_order })
}

function DepartmentDialog({ d, onClose, onSaved }: { d: Department; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(d.name)
  const [whole, setWhole] = useState(d.menu === null)
  const [canBill, setCanBill] = useState(d.can_bill)
  const allowed = useContext(ProductPages)
  const [menu, setMenu] = useState<Set<string>>(new Set(d.menu ?? MENU_PAGES.map((p) => p.href)))
  const [busy, start] = useTransition()
  const [err, setErr] = useState<string | null>(null)
  const toggle = (href: string) => { const n = new Set(menu); if (n.has(href)) n.delete(href); else n.add(href); setMenu(n) }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{d.name}</DialogTitle>
          <DialogDescription>What people in this department see in the menu. Always shown: Dashboard, My stages, Expenses, Tasks.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5"><Label htmlFor="dp-name">Name</Label><Input id="dp-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} className="size-4 accent-[var(--primary)]" />
          Whole menu (including anything added later)
        </label>
        {!whole && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
            {AREAS.map((area) => {
              const pages = MENU_PAGES.filter((p) => p.area === area && (!allowed || p.href === '/admin' || allowed.includes(p.href)))
              if (pages.length === 0) return null
              return (
                <fieldset key={area} className="flex flex-col gap-1">
                  <legend className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">{area}</legend>
                  {pages.map((p) => (
                    <label key={p.href} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={menu.has(p.href)} onChange={() => toggle(p.href)} className="size-4 accent-[var(--primary)]" />
                      {p.label}
                    </label>
                  ))}
                </fieldset>
              )
            })}
          </div>
        )}
        <p className="text-xs text-muted-foreground">{ALWAYS_VISIBLE.length} pages are always visible. Managers see Settings only if “Settings (managers)” is ticked.</p>
        <label className="flex items-start gap-2 text-sm border-t border-border pt-3">
          <input type="checkbox" checked={canBill} onChange={(e) => setCanBill(e.target.checked)} className="size-4 mt-0.5 accent-[var(--primary)]" />
          <span>Raises invoices and records payments
            <span className="block text-xs text-muted-foreground">Team members here can create and issue invoices and record payments. Cancelling and writing off stay with managers.</span>
          </span>
        </label>
        {err && <p className="text-sm text-destructive">{err}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || name.trim().length < 2} onClick={() => { setErr(null); start(async () => {
            const r = await updateDepartment(d.id, { name, menu: whole ? null : Array.from(menu), can_bill: canBill })
            if ('error' in r) { setErr(r.error); return }
            onSaved()
          }) }}>{busy && <Loader2 className="size-3.5 animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
