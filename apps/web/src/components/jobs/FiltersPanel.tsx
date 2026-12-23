/**
 * Filters panel shared by the desktop sidebar and the mobile drawer.
 * Controlled: receives the current filters and an onChange patch.
 */
import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { JOB_TYPES, WORK_MODES, type JobType, type WorkMode } from "@hirepulse/shared";
import type { CountEntry } from "@hirepulse/shared";
import type { JobFilters } from "../../lib/jobFilters";
import { toggleInArray } from "../../lib/jobFilters";
import { Button, Input, Select } from "../ui";

const jobTypeLabels: Record<JobType, string> = {
  full_time: "Full-time",
  internship: "Internship",
  contract: "Contract",
};

const workModeLabels: Record<WorkMode, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

export interface FiltersPanelProps {
  filters: JobFilters;
  onChange: (patch: Partial<JobFilters>) => void;
  onClearAll: () => void;
  categories?: CountEntry[];
  techStacks?: CountEntry[];
}

export function FiltersPanel({
  filters,
  onChange,
  onClearAll,
  categories = [],
  techStacks = [],
}: FiltersPanelProps) {
  // Keyword input is debounced: local value syncs with the URL after 300ms.
  const [keyword, setKeyword] = useState(filters.q ?? "");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setKeyword(filters.q ?? "");
  }, [filters.q]);
  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  const onKeywordChange = (value: string) => {
    setKeyword(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => onChange({ q: value || undefined }), 300);
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <label htmlFor="filter-q" className="mb-1.5 block text-sm font-medium text-foreground">
          Keyword
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            id="filter-q"
            type="search"
            placeholder="Role, skill or company"
            className="pl-9"
            value={keyword}
            onChange={(e) => onKeywordChange(e.target.value)}
          />
        </div>
      </div>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-foreground">Job type</legend>
        <div className="flex flex-col gap-1.5">
          {JOB_TYPES.map((t) => (
            <label key={t} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                className="size-4 rounded border-border accent-[var(--primary)]"
                checked={filters.jobType?.includes(t) ?? false}
                onChange={() => onChange({ jobType: toggleInArray(filters.jobType, t) })}
              />
              {jobTypeLabels[t]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-foreground">Work mode</legend>
        <div className="flex flex-col gap-1.5">
          {WORK_MODES.map((m) => (
            <label key={m} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                className="size-4 rounded border-border accent-[var(--primary)]"
                checked={filters.workMode?.includes(m) ?? false}
                onChange={() => onChange({ workMode: toggleInArray(filters.workMode, m) })}
              />
              {workModeLabels[m]}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor="filter-category" className="mb-1.5 block text-sm font-medium text-foreground">
          Category
        </label>
        <Select
          id="filter-category"
          value={filters.category ?? ""}
          onChange={(e) => onChange({ category: e.target.value || undefined })}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.value} value={c.value}>
              {c.value} ({c.count})
            </option>
          ))}
        </Select>
      </div>

      {techStacks.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-foreground">Tech stack</legend>
          <div className="flex flex-wrap gap-2">
            {techStacks.slice(0, 16).map((t) => {
              const active = filters.techStack?.includes(t.value) ?? false;
              return (
                <button
                  key={t.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ techStack: toggleInArray(filters.techStack, t.value) })}
                  className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-surface text-muted hover:border-primary/40 hover:text-foreground"
                  }`}
                >
                  {t.value}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      <Button variant="secondary" size="sm" onClick={onClearAll}>
        Clear all filters
      </Button>
    </div>
  );
}
