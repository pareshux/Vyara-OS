/**
 * Indian GST state codes and GSTIN checks.
 * Capability: Finance / Platform · STAB-09.
 *
 * One list for the whole app (it used to be copied into the PO action
 * and the PO form). Plain module so client components can import it.
 */

export type GstState = { code: string; name: string }

/** States and union territories as GST numbers them (current names). */
export const GST_STATES: readonly GstState[] = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
] as const

// Older names still found in stored addresses.
const ALIASES: Record<string, string> = {
  'daman and diu': '25',
  'dadra and nagar haveli': '26',
  'orissa': '21',
  'pondicherry': '34',
  'new delhi': '07',
}

const BY_NAME: Record<string, string> = Object.fromEntries(
  GST_STATES.map((s) => [s.name.toLowerCase(), s.code]),
)

/** GST state code for a state name ("Gujarat" → "24"), or null. */
export function stateCodeFor(stateName: string | null | undefined): string | null {
  if (!stateName) return null
  const k = stateName.trim().toLowerCase()
  return BY_NAME[k] ?? ALIASES[k] ?? null
}

export function stateNameFor(code: string | null | undefined): string | null {
  if (!code) return null
  return GST_STATES.find((s) => s.code === code)?.name ?? null
}

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** The 15th character of a GSTIN, computed from the first 14. */
export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(v / 36) + (v % 36)
  }
  return CHARS[(36 - (sum % 36)) % 36]
}

/**
 * Why a GSTIN is wrong, or null if it's fine. When a state is given,
 * the GSTIN's first two digits must be that state's code.
 */
export function gstinProblem(gstin: string, stateCode?: string | null): string | null {
  const g = gstin.trim().toUpperCase()
  if (!GSTIN_RE.test(g)) return 'A GSTIN is 15 characters, like 24AABCV1234F1Z5.'
  if (!GST_STATES.some((s) => s.code === g.slice(0, 2)) && g.slice(0, 2) !== '25' && g.slice(0, 2) !== '97') {
    return `${g.slice(0, 2)} isn’t a GST state code.`
  }
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return 'The last character doesn’t match — check for a typo.'
  if (stateCode && g.slice(0, 2) !== stateCode) {
    return `This GSTIN is for ${stateNameFor(g.slice(0, 2)) ?? 'state ' + g.slice(0, 2)}, not the state chosen.`
  }
  return null
}

/** PAN: 5 letters, 4 digits, 1 letter. */
export function panProblem(pan: string): string | null {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan.trim().toUpperCase()) ? null : 'A PAN is 10 characters, like AABCV1234F.'
}
