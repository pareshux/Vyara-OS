// STAB-14: imports moved to Settings → Import data (preview, matching, undo).
import { redirect } from 'next/navigation'

export default function OldImportPage() {
  redirect('/admin/import?kind=opening_receivables')
}
