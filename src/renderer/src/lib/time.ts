const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' })
const full = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' })
const short = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' })
const shortYear = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })

/** Compact age like "agora", "3 min", "5 h", "2 d", "12 de mar." */
export function shortAge(iso: string, now = Date.now()): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 45) return 'agora'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h`
  const d = Math.round(h / 24)
  if (d < 7) return `${d} d`
  const date = new Date(t)
  return date.getFullYear() === new Date(now).getFullYear() ? short.format(date) : shortYear.format(date)
}

export function fullDate(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? '' : full.format(new Date(t))
}

export function relative(iso: string): string {
  const t = Date.parse(iso)
  const diff = (t - Date.now()) / 1000
  const abs = Math.abs(diff)
  if (abs < 60) return rtf.format(Math.round(diff), 'second')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  return rtf.format(Math.round(diff / 86400), 'day')
}

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
export function formatCount(n: number): string {
  return n < 10000 ? String(n) : compact.format(n)
}
