'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Camera, Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'
import { setMyAvatar, updateMyProfile } from '@/lib/actions/team'

const MAX_PHOTO = 4 * 1024 * 1024

export function ProfileForm({ tenantId, userId, email, fullName, phone, avatarUrl }: {
  tenantId: string; userId: string; email: string; fullName: string; phone: string; avatarUrl: string | null
}) {
  const router = useRouter()
  const [name, setName] = useState(fullName)
  const [mobile, setMobile] = useState(phone)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [preview, setPreview] = useState<string | null>(avatarUrl)
  const fileRef = useRef<HTMLInputElement>(null)
  const dirty = name.trim() !== fullName || mobile.trim() !== phone

  const initials = (name || email || 'U').split(' ').map((w) => w.charAt(0).toUpperCase()).slice(0, 2).join('')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const r = await updateMyProfile({ full_name: name, phone: mobile })
    setSaving(false)
    if ('error' in r) { toast.error(r.error); return }
    toast.success('Profile saved')
    router.refresh()
  }

  async function pick(file: File) {
    if (!file.type.startsWith('image/')) { toast.error('Choose a photo'); return }
    if (file.size > MAX_PHOTO) { toast.error('Photo is over 4 MB — choose a smaller one'); return }
    setUploading(true)
    const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
    const path = `${tenantId}/avatar/${userId}/${Date.now()}.${ext}`
    const supabase = createClient()
    const { error } = await supabase.storage.from('ai-uploads').upload(path, file, { contentType: file.type })
    if (error) { setUploading(false); toast.error('Upload failed. Try again.'); return }
    const r = await setMyAvatar(path)
    setUploading(false)
    if ('error' in r) { toast.error(r.error); return }
    setPreview(URL.createObjectURL(file))
    toast.success('Photo updated')
    router.refresh()
  }

  async function removePhoto() {
    setUploading(true)
    const r = await setMyAvatar(null)
    setUploading(false)
    if ('error' in r) { toast.error(r.error); return }
    setPreview(null)
    toast.success('Photo removed')
    router.refresh()
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        {preview
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={preview} alt="" className="size-14 rounded-full object-cover border border-border" />
          : <div className="size-14 rounded-full bg-primary/10 flex items-center justify-center text-primary font-semibold text-lg select-none">{initials}</div>}
        <div className="flex flex-col gap-1.5 min-w-0">
          <span className="text-sm text-muted-foreground truncate">{email}</span>
          <div className="flex gap-2">
            <input ref={fileRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(f) }} />
            <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Camera className="size-3.5" />}
              {preview ? 'Change photo' : 'Add photo'}
            </Button>
            {preview && (
              <Button type="button" size="sm" variant="ghost" disabled={uploading} onClick={removePhoto} aria-label="Remove photo">
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pf-name">Name</Label>
        <Input id="pf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pf-phone">Mobile</Label>
        <Input id="pf-phone" value={mobile} onChange={(e) => setMobile(e.target.value)} inputMode="tel" placeholder="98250 12345" />
      </div>
      <Button type="submit" disabled={!dirty || saving || !name.trim()} className="self-start">
        {saving && <Loader2 className="size-3.5 animate-spin" />} Save changes
      </Button>
    </form>
  )
}
