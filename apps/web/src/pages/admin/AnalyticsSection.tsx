/**
 * /admin/analytics - range selector, KPI cards, lazy-loaded SVG charts
 * (line chart for daily series, bar chart for top categories) and a rate
 * list. Charts are pure accessible SVG (React.lazy keeps them out of the
 * main bundle) with a visually hidden data table for screen readers.
 */
import { Suspense, lazy } from "react";
import type { AdminAnalytics } from "@hirepulse/shared";
import { Card, Skeleton } from "../../components/ui";
import { formatRate } from "../../lib/admin-ui";

const LineChart = lazy(() => import("./AnalyticsCharts").then((m) => ({ default: m.LineChart })));
const BarChart = lazy(() => import("./AnalyticsCharts").then((m) => ({ default: m.BarChart })));

export default function AnalyticsSection({ data }: { data: AdminAnalytics }) {
  const rates: Array<{ label: string; value: string; hint: string }> = [
    { label: "Applications per live job", value: data.rates.applicationsPerLiveJob.toFixed(2), hint: "total applications / live jobs" },
    { label: "Shortlist rate", value: formatRate(data.rates.shortlistRate), hint: "shortlisted or later / total applications" },
    { label: "Interview rate", value: formatRate(data.rates.interviewRate), hint: "interviewed or hired / total applications" },
    { label: "Hire rate", value: formatRate(data.rates.hireRate), hint: "hired / total applications" },
    { label: "Rejection rate", value: formatRate(data.rates.rejectionRate), hint: "rejected / total applications" },
  ];

  return (
    <div className="mt-8 grid gap-6 lg:grid-cols-2">
      <Card className="p-5 lg:col-span-2">
        <h2 className="text-lg font-semibold text-foreground">Daily activity ({data.range})</h2>
        <Suspense fallback={<Skeleton className="mt-3 h-56 w-full" />}>
          <LineChart series={data.series} />
        </Suspense>
        {/* Screen-reader table version of the chart */}
        <table className="sr-only">
          <caption>
            Daily applications, new jobs and new users over the last {data.range}
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Applications</th>
              <th scope="col">New jobs</th>
              <th scope="col">New users</th>
            </tr>
          </thead>
          <tbody>
            {data.series.map((p) => (
              <tr key={p.date}>
                <td>{p.date}</td>
                <td>{p.applications}</td>
                <td>{p.newJobs}</td>
                <td>{p.newUsers}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="p-5">
        <h2 className="text-lg font-semibold text-foreground">Top categories</h2>
        <Suspense fallback={<Skeleton className="mt-3 h-56 w-full" />}>
          <BarChart categories={data.topCategories} />
        </Suspense>
        <table className="sr-only">
          <caption>Top categories by applications and live jobs</caption>
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Applications</th>
              <th scope="col">Live jobs</th>
            </tr>
          </thead>
          <tbody>
            {data.topCategories.map((c) => (
              <tr key={c.category}>
                <td>{c.category}</td>
                <td>{c.applications}</td>
                <td>{c.liveJobs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="p-5">
        <h2 className="text-lg font-semibold text-foreground">Conversion rates</h2>
        <div className="mt-3 space-y-2.5">
          {/* Rows of metric cards, not a definition list: dl allows only
              dt/dd (optionally wrapped in one div) as direct children, and
              these rows carry a value column too. */}
          {rates.map((rate) => (
            <div key={rate.label} className="flex items-center justify-between gap-3 rounded-[var(--radius-input)] border border-border bg-background px-3 py-2">
              <div>
                <p className="text-sm font-medium text-foreground">{rate.label}</p>
                <p className="text-xs text-muted">{rate.hint}</p>
              </div>
              <span className="text-lg font-bold text-primary">
                {rate.value}
                <span className="sr-only"> {rate.label}</span>
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
