/**
 * Accessible SVG charts for /admin/analytics (Phase 5), loaded via React.lazy.
 * Pure SVG: no chart library, dark-mode correct via design tokens, series
 * labeled, role="img" + aria-label summaries, plus sr-only tables in the
 * parent section.
 */
import type { AdminAnalytics } from "@hirepulse/shared";

const W = 640;
const H = 260;
const PAD = { left: 44, right: 12, top: 14, bottom: 28 };
const BAR_PAD_LEFT = 110;

function niceMax(values: number[]): number {
  const max = Math.max(1, ...values);
  const pow = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / pow) * pow;
}

export function LineChart({ series }: { series: AdminAnalytics["series"] }) {
  const appsMax = niceMax(series.map((p) => p.applications));
  const otherMax = niceMax(series.flatMap((p) => [p.newJobs, p.newUsers]));
  const scaleApps = (v: number) => H - PAD.bottom - (v / appsMax) * (H - PAD.top - PAD.bottom);
  const scaleOther = (v: number) => H - PAD.bottom - (v / otherMax) * (H - PAD.top - PAD.bottom);
  const x = (i: number) => PAD.left + (i / Math.max(1, series.length - 1)) * (W - PAD.left - PAD.right);
  const line = (get: (p: AdminAnalytics["series"][number]) => number, scale: (v: number) => number) =>
    series.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${scale(get(p)).toFixed(1)}`).join(" ");
  const labelEvery = Math.ceil(series.length / 10);

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-64 w-full" role="img" aria-label={`Line chart: applications, new jobs and new users per day over ${series.length} days`}>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom - f * (H - PAD.top - PAD.bottom)} y2={H - PAD.bottom - f * (H - PAD.top - PAD.bottom)} className="stroke-border" strokeWidth="1" />
        ))}
        <path d={line((p) => p.applications, scaleApps)} fill="none" className="stroke-primary" strokeWidth="2.5" strokeLinecap="round" />
        <path d={line((p) => p.newJobs, scaleOther)} fill="none" className="stroke-accent" strokeWidth="2" strokeDasharray="5 4" />
        <path d={line((p) => p.newUsers, scaleOther)} fill="none" className="stroke-warning" strokeWidth="2" strokeDasharray="2 4" />
        {series.map((p, i) =>
          i % labelEvery === 0 ? (
            <text key={p.date} x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted text-[10px]">
              {p.date.slice(5)}
            </text>
          ) : null,
        )}
        <text x={PAD.left} y={PAD.top} className="fill-muted text-[10px]" textAnchor="start">
          max {appsMax} (applications) / {otherMax} (jobs, users)
        </text>
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-5 bg-primary" /> Applications
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-5 bg-accent" /> New jobs
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-5 bg-warning" /> New users
        </span>
      </figcaption>
    </figure>
  );
}

export function BarChart({ categories }: { categories: AdminAnalytics["topCategories"] }) {
  const barMax = niceMax(categories.flatMap((c) => [c.applications, c.liveJobs]));
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${40 + 44 * categories.length}`} className="w-full" role="img" aria-label={`Bar chart: top ${categories.length} categories by applications and live jobs`}>
        {/* wider left pad for category names */}

        {categories.map((c, i) => {
          const y = 24 + i * 44;
          const wApps = Math.max(1, (c.applications / barMax) * (W - BAR_PAD_LEFT - 60));
          const wJobs = Math.max(1, (c.liveJobs / barMax) * (W - BAR_PAD_LEFT - 60));
          return (
            <g key={c.category}>
              <text x={BAR_PAD_LEFT - 8} y={y + 10} textAnchor="end" className="fill-foreground text-[11px]">
                {c.category}
              </text>
              <rect x={BAR_PAD_LEFT} y={y} width={wApps} height={12} className="fill-primary" rx="3">
                <title>{`${c.category}: ${c.applications} applications`}</title>
              </rect>
              <rect x={BAR_PAD_LEFT} y={y + 16} width={wJobs} height={12} className="fill-accent" rx="3">
                <title>{`${c.category}: ${c.liveJobs} live jobs`}</title>
              </rect>
              <text x={BAR_PAD_LEFT + Math.max(wApps, wJobs) + 6} y={y + 12} className="fill-muted text-[10px]">
                {c.applications} / {c.liveJobs}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-sm bg-primary" /> Applications
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-sm bg-accent" /> Live jobs
        </span>
      </figcaption>
    </figure>
  );
}
