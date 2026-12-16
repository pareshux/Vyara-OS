// Capability: Platform (attachments) — sign many image paths in one call so
// a feed of photos paints without one request per picture (STAB-21/22).
import type { SupabaseClient } from '@supabase/supabase-js'
import { ATTACHMENT_BUCKET } from '@/lib/attachments/path'

export async function signImages(
  supabase: SupabaseClient,
  rows: Array<{ id: string; storage_path: string; mime_type: string; kind?: string }>,
  expiresInSec = 3600,
): Promise<Map<string, string>> {
  // A photo counts by its kind too: storage can report a generic type for a camera upload.
  const imgs = rows.filter((r) => (r.mime_type.startsWith('image/') || r.kind === 'photo' || r.kind === 'signature') && r.storage_path)
  const out = new Map<string, string>()
  if (imgs.length === 0) return out
  const { data } = await supabase.storage.from(ATTACHMENT_BUCKET).createSignedUrls(imgs.map((r) => r.storage_path), expiresInSec)
  const byPath = new Map<string, string>()
  for (const d of data ?? []) if (d.signedUrl && d.path) byPath.set(d.path, d.signedUrl)
  for (const r of imgs) { const u = byPath.get(r.storage_path); if (u) out.set(r.id, u) }
  return out
}
