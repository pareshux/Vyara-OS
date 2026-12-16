'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Pencil, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { createProduct, updateProduct, type ProductInput, type ProductMasters, type ProductRow } from '@/lib/actions/products'

type Filter = 'all' | 'goods' | 'services' | 'retired'

const money = (v: number | null) => (v == null ? '—' : `₹${v.toLocaleString('en-IN')}`)

export function ProductsEditor({ products, masters, canEdit }: { products: ProductRow[]; masters: ProductMasters; canEdit: boolean }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<ProductRow | 'new' | null>(null)

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return products.filter((p) => {
      if (filter === 'retired' ? p.is_active : !p.is_active) return false
      if (filter === 'goods' && !p.is_stocked) return false
      if (filter === 'services' && p.is_stocked) return false
      return !t || p.name.toLowerCase().includes(t) || p.sku_code.toLowerCase().includes(t) || (p.category ?? '').toLowerCase().includes(t)
    })
  }, [products, q, filter])

  const counts = {
    all: products.filter((p) => p.is_active).length,
    goods: products.filter((p) => p.is_active && p.is_stocked).length,
    services: products.filter((p) => p.is_active && !p.is_stocked).length,
    retired: products.filter((p) => !p.is_active).length,
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="size-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, SKU, category" className="h-8 w-64 pl-8" aria-label="Search products" />
        </div>
        {(['all', 'goods', 'services', 'retired'] as const).map((f) => (
          <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'goods' ? 'Goods' : f === 'services' ? 'Services' : 'Retired'} · {counts[f]}
          </Button>
        ))}
        {canEdit && (
          <Button size="sm" className="ml-auto" onClick={() => setEditing('new')}><Plus className="size-3.5" /> New product</Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/50 text-left text-muted-foreground">
              <th className="px-3 py-2 font-medium">SKU</th>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Unit</th>
              <th className="px-3 py-2 font-medium">HSN / SAC</th>
              <th className="px-3 py-2 font-medium text-right">GST</th>
              <th className="px-3 py-2 font-medium text-right">Price</th>
              <th className="px-3 py-2 font-medium text-right">In stock</th>
              {canEdit && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className="border-b border-border last:border-0">
                <td className="px-3 py-2 font-mono text-xs">{p.sku_code}</td>
                <td className="px-3 py-2">
                  {p.name}
                  {p.category && <span className="block text-xs text-muted-foreground">{p.category}</span>}
                </td>
                <td className="px-3 py-2">
                  <Badge variant="outline" className="text-xs">{p.is_stocked ? 'Goods' : 'Service'}</Badge>
                </td>
                <td className="px-3 py-2 text-muted-foreground">{p.unit}</td>
                <td className="px-3 py-2 font-mono text-xs">{p.hsn_code ?? <span className="text-amber-700">missing</span>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{p.gst_pct == null ? '—' : `${p.gst_pct}%`}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(p.base_price)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{p.is_stocked ? p.in_stock.toLocaleString('en-IN') : '—'}</td>
                {canEdit && (
                  <td className="px-3 py-2 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}><Pencil className="size-3.5" /></Button>
                  </td>
                )}
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={canEdit ? 9 : 8} className="px-3 py-8 text-center text-muted-foreground">
                {products.length === 0 ? 'No products yet. Add your first one, or import your list from Excel.' : 'Nothing matches.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <ProductDialog
          product={editing === 'new' ? null : editing}
          masters={masters}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

function ProductDialog({ product, masters, onClose }: { product: ProductRow | null; masters: ProductMasters; onClose: () => void }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const defaultRate = masters.taxRates.find((t) => t.is_default)?.id ?? ''
  const [f, setF] = useState({
    sku_code: product?.sku_code ?? '',
    name: product?.name ?? '',
    category: product?.category ?? '',
    unit: product?.unit ?? masters.units[0] ?? '',
    hsn_code: product?.hsn_code ?? '',
    gst: product ? product.default_tax_rate_id ?? '' : defaultRate,
    base_price: product?.base_price?.toString() ?? '',
    mrp: product?.mrp?.toString() ?? '',
    is_stocked: product?.is_stocked ?? true,
    is_active: product?.is_active ?? true,
    description: product?.description ?? '',
  })
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const num = (v: string) => (v.trim() === '' ? null : Number(v))

  function save() {
    const input: ProductInput = {
      sku_code: f.sku_code, name: f.name, category: f.category, unit: f.unit, hsn_code: f.hsn_code,
      default_tax_rate_id: f.gst || null, base_price: num(f.base_price), mrp: num(f.mrp),
      is_stocked: f.is_stocked, is_active: f.is_active, description: f.description,
    }
    start(async () => {
      const r = product ? await updateProduct(product.id, input) : await createProduct(input)
      if ('error' in r) { toast.error(r.error); return }
      toast.success(product ? `${f.name} saved` : `${f.name} added`)
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{product ? 'Edit product' : 'New product'}</DialogTitle></DialogHeader>
        <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save() }}>
          <div className="col-span-2 flex gap-2">
            <Button type="button" size="sm" variant={f.is_stocked ? 'default' : 'outline'} onClick={() => set('is_stocked', true)}>Goods — kept in stock</Button>
            <Button type="button" size="sm" variant={!f.is_stocked ? 'default' : 'outline'}
              disabled={!!product && product.is_stocked && product.in_stock > 0}
              onClick={() => set('is_stocked', false)}>Service — not stocked</Button>
          </div>
          {!!product && product.is_stocked && product.in_stock > 0 && (
            <p className="col-span-2 text-xs text-muted-foreground">Has {product.in_stock.toLocaleString('en-IN')} {product.unit} in stock, so it can’t become a service.</p>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-sku">SKU code</Label>
            <Input id="p-sku" value={f.sku_code} onChange={(e) => set('sku_code', e.target.value)} maxLength={60} required />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-cat">Category</Label>
            <Input id="p-cat" value={f.category} onChange={(e) => set('category', e.target.value)} maxLength={40} placeholder="e.g. Indoor unit" />
          </div>
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor="p-name">Name</Label>
            <Input id="p-name" value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={200} required />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-unit">Unit</Label>
            <select id="p-unit" className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" value={f.unit} onChange={(e) => set('unit', e.target.value)}>
              {product && !masters.units.includes(product.unit) && <option value={product.unit}>{product.unit}</option>}
              {masters.units.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
            {masters.units.length === 0 && <p className="text-xs text-amber-700">Add units first in Settings → Units.</p>}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-hsn">{f.is_stocked ? 'HSN code' : 'SAC code'}</Label>
            <Input id="p-hsn" value={f.hsn_code} onChange={(e) => set('hsn_code', e.target.value)} inputMode="numeric" maxLength={8} placeholder={f.is_stocked ? 'e.g. 8415' : 'e.g. 995461'} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-gst">GST</Label>
            <select id="p-gst" className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" value={f.gst} onChange={(e) => set('gst', e.target.value)}>
              <option value="">Company default</option>
              {masters.taxRates.map((t) => <option key={t.id} value={t.id}>{t.rate_pct}%{t.is_default ? ' (default)' : ''}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-price">Price before GST (₹)</Label>
            <Input id="p-price" type="number" min={0} step="0.01" value={f.base_price} onChange={(e) => set('base_price', e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-mrp">MRP (₹)</Label>
            <Input id="p-mrp" type="number" min={0} step="0.01" value={f.mrp} onChange={(e) => set('mrp', e.target.value)} />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Active
            </label>
          </div>
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor="p-desc">Description</Label>
            <Textarea id="p-desc" rows={2} value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={2000} />
          </div>
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : product ? 'Save changes' : 'Add product'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
