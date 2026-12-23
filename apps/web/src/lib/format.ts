/**
 * Small formatting utilities shared by job pages.
 */

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
};

type Salary = {
  min: number;
  max: number | null;
  currency: string;
  period: "year" | "month" | "hour" | "project";
};

/** "$60k" / "$6.8k" / "$45" - compact and locale-independent. */
function compactAmount(value: number, period: Salary["period"], symbol: string): string {
  if (period === "hour" || period === "project") {
    return `${symbol}${Number.isInteger(value) ? value : value.toFixed(2)}`;
  }
  const k = value / 1000;
  const rounded = k >= 100 ? Math.round(k) : Math.round(k * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${symbol}${text}k`;
}

/**
 * formatSalary({min:60000,max:90000,currency:"USD",period:"year"}) -> "$60k - $90k / year"
 * formatSalary(null) -> "Compensation not listed"
 */
export function formatSalary(salary: Salary | null): string {
  if (!salary || salary.min === null || salary.min === undefined) {
    return "Compensation not listed";
  }
  const symbol = CURRENCY_SYMBOLS[salary.currency] ?? `${salary.currency} `;
  const min = compactAmount(salary.min, salary.period, symbol);
  const max = salary.max !== null && salary.max !== undefined ? compactAmount(salary.max, salary.period, symbol) : null;
  const range = max ? `${min} - ${max}` : `${min}+`;
  return `${range} / ${salary.period}`;
}

/**
 * timeAgo("2026-12-09T...") -> "2d ago"
 * Buckets: just now (<1m), Xm, Xh, Xd, Xmo, Xy.
 */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.floor((now.getTime() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(months / 12);
  return `${years}y ago`;
}
