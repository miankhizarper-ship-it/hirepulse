/**
 * /employer/jobs/new and /employer/jobs/:id/edit - multi-section job form
 * (react-hook-form + shared JobInputSchema): Basics, Compensation (live
 * formatted preview), Details with character counters, tech stack tag input.
 * After save, a banner explains the moderation state.
 */
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Link, useNavigate, useParams } from "react-router";
import { CheckCircle2, Flag, Hourglass, X } from "lucide-react";
import { JOB_CATEGORIES, SALARY_PERIODS, JobInputSchema, type JobInput, type JobType, type WorkMode } from "@hirepulse/shared";
import { jobTypeLabel, workModeLabel } from "../../lib/labels";
import { useCreateJob, useEmployerJob, useUpdateJob } from "../../hooks/useEmployer";
import { usePageTitle } from "../../hooks/usePageTitle";
import { formatSalary } from "../../lib/format";
import { Badge, Button, Card, Container, ErrorState, Input, Skeleton, Textarea, useToast } from "../../components/ui";

const MAX_TECH = 12;
const TECH_SUGGESTIONS = ["React", "TypeScript", "Node.js", "Python", "Go", "PostgreSQL", "MongoDB", "AWS", "Kubernetes", "GraphQL", "Tailwind CSS", "Next.js"];

function ModerationBanner({ status, created }: { status: string; created: boolean }) {
  if (status === "approved") {
    return (
      <p className="inline-flex items-center gap-2 rounded-[var(--radius-card)] border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-foreground">
        <CheckCircle2 className="size-4 text-accent" aria-hidden /> Published - this job is live on the public job board.
      </p>
    );
  }
  if (status === "flagged") {
    return (
      <p className="inline-flex items-center gap-2 rounded-[var(--radius-card)] border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-foreground">
        <Flag className="size-4 text-danger" aria-hidden /> This job was flagged and needs re-review. Saving sends it back to moderation.
      </p>
    );
  }
  return (
    <p className="inline-flex items-center gap-2 rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
      <Hourglass className="size-4 text-warning" aria-hidden /> {created ? "Submitted for review" : "Saved and submitted for review"} - it goes live once approved.
    </p>
  );
}

function TechTagInput({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const suggestions = TECH_SUGGESTIONS.filter((s) => !value.includes(s)).slice(0, 8);

  function add(tag: string) {
    const clean = tag.trim().slice(0, 30);
    if (!clean || value.includes(clean) || value.length >= MAX_TECH) return;
    onChange([...value, clean]);
    setDraft("");
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {value.map((tag) => (
          <Badge key={tag} tone="neutral" className="inline-flex items-center gap-1">
            {tag}
            <button type="button" aria-label={`Remove ${tag}`} className="text-muted hover:text-danger" onClick={() => onChange(value.filter((t) => t !== tag))}>
              <X className="size-3" aria-hidden />
            </button>
          </Badge>
        ))}
        {value.length === 0 && <span className="text-xs text-muted">No tech tags yet.</span>}
      </div>
      <div className="mt-2 flex gap-2">
        <Input
          value={draft}
          maxLength={30}
          placeholder={`Add tech tag (${value.length}/${MAX_TECH})`}
          aria-label="New tech tag"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(draft);
            }
          }}
        />
        <Button type="button" variant="secondary" disabled={!draft.trim() || value.length >= MAX_TECH} onClick={() => add(draft)}>
          Add
        </Button>
      </div>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Tag suggestions">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="rounded-full border border-border px-2 py-0.5 text-xs text-muted hover:text-foreground">
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function JobFormPage({ mode }: { mode: "create" | "edit" }) {
  const params = useParams<{ id: string }>();
  const jobId = params.id;
  const navigate = useNavigate();
  const { toast } = useToast();
  const existing = useEmployerJob(mode === "edit" ? jobId : undefined);
  const create = useCreateJob();
  const update = useUpdateJob(jobId);
  const [banner, setBanner] = useState<string | null>(null);

  usePageTitle(mode === "edit" ? "Edit job" : "Post a job");

  const defaults = useMemo<z.input<typeof JobInputSchema>>(
    () => ({
      title: "",
      category: "Frontend",
      techStack: [],
      jobType: "full_time",
      workMode: "remote",
      location: "",
      salaryMin: null,
      salaryMax: null,
      currency: null,
      salaryPeriod: null,
      description: "",
      requirements: "",
    }),
    [],
  );

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<z.input<typeof JobInputSchema>, unknown, JobInput>({
    resolver: zodResolver(JobInputSchema),
    defaultValues: defaults,
  });

  useEffect(() => {
    if (mode === "edit" && existing.data?.job) {
      const j = existing.data.job;
      reset({
        title: j.title,
        category: (j.category as JobInput["category"]) ?? "Frontend",
        techStack: j.techStack ?? [],
        jobType: j.jobType,
        workMode: j.workMode,
        location: j.location ?? "",
        salaryMin: j.salaryMin ?? null,
        salaryMax: j.salaryMax ?? null,
        currency: j.currency ?? null,
        salaryPeriod: j.salaryPeriod ?? null,
        description: j.description,
        requirements: j.requirements ?? "",
      });
    }
  }, [mode, existing.data, reset]);

  const values = watch();
  const salaryPreview = useMemo(
    () => formatSalary({ min: values.salaryMin ?? 0, max: values.salaryMax ?? null, currency: values.currency ?? "USD", period: values.salaryPeriod ?? "year" }),
    [values.salaryMin, values.salaryMax, values.currency, values.salaryPeriod],
  );

  if (mode === "edit" && existing.isLoading) {
    return (
      <div className="py-6">
        <Container className="max-w-3xl">
          <Skeleton className="h-10 w-40" />
          <div className="mt-6 space-y-4">
            <Skeleton className="h-96 w-full" />
          </div>
        </Container>
      </div>
    );
  }
  if (mode === "edit" && (existing.isError || !existing.data)) {
    return (
      <div className="py-10">
        <Container className="max-w-2xl">
          <ErrorState message={(existing.error as Error)?.message ?? "Job not found."} onRetry={() => void existing.refetch()} />
        </Container>
      </div>
    );
  }
  if (mode === "edit" && existing.data?.job.status === "closed") {
    return (
      <div className="py-10">
        <Container className="max-w-2xl">
          <ErrorState message="Closed jobs are read-only." />
          <p className="mt-3">
            <Link to="/employer/jobs">
              <Button variant="secondary">Back to job posts</Button>
            </Link>
          </p>
        </Container>
      </div>
    );
  }

  const busy = isSubmitting || create.isPending || update.isPending;
  const currentStatus = existing.data?.job.moderationStatus;

  const onSubmit = handleSubmit(async (values) => {
    try {
      if (mode === "create") {
        const created = await create.mutateAsync(values);
        toast({ title: "Job created", tone: "success" });
        navigate(`/employer/jobs/${created.job.id}/edit`);
      } else {
        const saved = await update.mutateAsync(values);
        setBanner(saved.job.moderationStatus);
        toast({ title: "Job saved", tone: "success" });
      }
    } catch (err) {
      toast({ title: "Could not save the job", description: (err as Error).message, tone: "error" });
    }
  });

  return (
    <div className="py-6">
      <Container className="max-w-3xl">
        <nav className="mb-3 text-sm text-muted" aria-label="Breadcrumb">
          <Link to="/employer/jobs" className="hover:text-foreground">
            Job posts
          </Link>
          <span aria-hidden> / </span>
          <span className="text-foreground">{mode === "edit" ? "Edit job" : "Post a job"}</span>
        </nav>
        <h1 className="text-2xl font-bold text-foreground">{mode === "edit" ? values.title || "Edit job" : "Post a job"}</h1>
        {mode === "edit" && currentStatus && (
          <div className="mt-3">
            <ModerationBanner status={banner ?? currentStatus} created={banner === null} />
          </div>
        )}

        <form onSubmit={onSubmit} noValidate className="mt-5 space-y-5">
          {/* Basics */}
          <Card className="p-5">
            <h2 className="text-lg font-semibold text-foreground">Basics</h2>
            <div className="mt-4 grid gap-4">
              <div>
                <label htmlFor="title" className="mb-1.5 block text-sm font-medium text-foreground">
                  Job title <span className="text-danger">*</span>
                </label>
                <Input id="title" aria-invalid={Boolean(errors.title)} {...register("title")} />
                {errors.title && <p className="mt-1 text-xs text-danger">{errors.title.message}</p>}
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="category" className="mb-1.5 block text-sm font-medium text-foreground">
                    Category <span className="text-danger">*</span>
                  </label>
                  <select
                    id="category"
                    {...register("category")}
                    className="h-9 w-full rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    {JOB_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  {errors.category && <p className="mt-1 text-xs text-danger">{errors.category.message}</p>}
                </div>
                <div>
                  <label htmlFor="jobType" className="mb-1.5 block text-sm font-medium text-foreground">
                    Job type <span className="text-danger">*</span>
                  </label>
                  <select
                    id="jobType"
                    {...register("jobType")}
                    className="h-9 w-full rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    {(Object.keys(jobTypeLabel) as JobType[]).map((t) => (
                      <option key={t} value={t}>
                        {jobTypeLabel[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="workMode" className="mb-1.5 block text-sm font-medium text-foreground">
                    Work mode <span className="text-danger">*</span>
                  </label>
                  <select
                    id="workMode"
                    {...register("workMode")}
                    className="h-9 w-full rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    {(Object.keys(workModeLabel) as WorkMode[]).map((w) => (
                      <option key={w} value={w}>
                        {workModeLabel[w]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="location" className="mb-1.5 block text-sm font-medium text-foreground">
                  Location {values.workMode === "remote" ? <span className="text-muted">(optional for remote)</span> : <span className="text-danger">*</span>}
                </label>
                <Input id="location" placeholder={values.workMode === "remote" ? "Remote" : "e.g. Berlin, Germany"} aria-invalid={Boolean(errors.location)} {...register("location")} />
                {errors.location && <p className="mt-1 text-xs text-danger">{errors.location.message}</p>}
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-medium text-foreground">
                  Tech stack <span className="text-muted">(max {MAX_TECH})</span>
                </span>
                <TechTagInput value={values.techStack ?? []} onChange={(next) => setValue("techStack", next, { shouldDirty: true })} />
              </div>
            </div>
          </Card>

          {/* Compensation */}
          <Card className="p-5">
            <h2 className="text-lg font-semibold text-foreground">Compensation</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-4">
              <div>
                <label htmlFor="salaryMin" className="mb-1.5 block text-sm font-medium text-foreground">
                  Salary min
                </label>
                <Input id="salaryMin" type="number" min={0} {...register("salaryMin", { setValueAs: (v) => (v === "" || v === null ? null : Number(v)) })} />
                {errors.salaryMin && <p className="mt-1 text-xs text-danger">{errors.salaryMin.message}</p>}
              </div>
              <div>
                <label htmlFor="salaryMax" className="mb-1.5 block text-sm font-medium text-foreground">
                  Salary max
                </label>
                <Input id="salaryMax" type="number" min={0} {...register("salaryMax", { setValueAs: (v) => (v === "" || v === null ? null : Number(v)) })} />
                {errors.salaryMax && <p className="mt-1 text-xs text-danger">{errors.salaryMax.message}</p>}
              </div>
              <div>
                <label htmlFor="currency" className="mb-1.5 block text-sm font-medium text-foreground">
                  Currency
                </label>
                <select
                  id="currency"
                  {...register("currency", { setValueAs: (v) => (v === "" ? null : v) })}
                  className="h-9 w-full rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-foreground"
                >
                  <option value="">—</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                </select>
              </div>
              <div>
                <label htmlFor="salaryPeriod" className="mb-1.5 block text-sm font-medium text-foreground">
                  Period
                </label>
                <select
                  id="salaryPeriod"
                  {...register("salaryPeriod", { setValueAs: (v) => (v === "" ? null : v) })}
                  className="h-9 w-full rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-foreground"
                >
                  <option value="">—</option>
                  {SALARY_PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {salaryPreview && (
              <p className="mt-3 text-sm text-muted" aria-live="polite">
                Preview: <span className="font-medium text-foreground">{salaryPreview}</span>
              </p>
            )}
            {(errors.salaryMin || errors.salaryMax || errors.description?.type === "custom") && (
              <p className="mt-2 text-xs text-danger">{errors.salaryMin?.message ?? errors.salaryMax?.message ?? ""}</p>
            )}
          </Card>

          {/* Details */}
          <Card className="p-5">
            <h2 className="text-lg font-semibold text-foreground">Details</h2>
            <div className="mt-4 grid gap-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="description" className="text-sm font-medium text-foreground">
                    Description <span className="text-danger">*</span>
                  </label>
                  <span className="text-xs text-muted">{(values.description ?? "").length}/10000 (min 50)</span>
                </div>
                <Textarea id="description" rows={8} aria-invalid={Boolean(errors.description)} {...register("description")} />
                {errors.description && <p className="mt-1 text-xs text-danger">{errors.description.message}</p>}
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="requirements" className="text-sm font-medium text-foreground">
                    Requirements
                  </label>
                  <span className="text-xs text-muted">{(values.requirements ?? "").length}/5000</span>
                </div>
                <Textarea id="requirements" rows={5} aria-invalid={Boolean(errors.requirements)} {...register("requirements")} />
                {errors.requirements && <p className="mt-1 text-xs text-danger">{errors.requirements.message}</p>}
              </div>
            </div>
          </Card>

          <div className="flex gap-2">
            <Button type="submit" loading={busy}>
              {mode === "create" ? "Create job" : "Save changes"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => navigate("/employer/jobs")}>
              Cancel
            </Button>
            {mode === "edit" && isDirty && <span className="self-center text-xs text-muted">Unsaved changes</span>}
          </div>
        </form>
      </Container>
    </div>
  );
}

