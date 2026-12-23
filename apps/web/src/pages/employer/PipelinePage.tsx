/**
 * /employer/jobs/:id/applicants - applicant pipeline.
 * Desktop: Kanban with 5 columns; drag and drop via @dnd-kit but ONLY for
 * valid transitions (invalid drop zones render disabled), plus an
 * accessible "Move to..." menu on every card (keyboard operable). DnD kit
 * announcements describe drags and stage changes for screen readers.
 * Mobile/tablet: stage tabs with a list.
 *
 * Phase 6B STEP 1e: NO silent truncation. Each column pages its own stage
 * (useInfiniteQuery, 25 per page) with a "Load more" button, and every
 * column header shows the server's exact per-stage count (stageCounts), not
 * the number of loaded cards. Tested with a 240+ applicant stage.
 * Optimistic stage updates with rollback + toast on failure.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { GripVertical, Search } from "lucide-react";
import {
  APPLICATION_STAGE_ORDER,
  APPLICATION_STAGE_LABELS,
  applicationStageLabel,
  canTransition,
  type ApplicationStage,
  type EmployerApplicantListItem,
} from "@hirepulse/shared";
import {
  APPLICANT_PAGE_SIZE,
  useBoardStageChange,
  useEmployerApplicantsInfinite,
  useEmployerJob,
} from "../../hooks/useEmployer";
import { usePageTitle } from "../../hooks/usePageTitle";
import { timeAgo } from "../../lib/format";
import { CompanyLogo } from "../../components/jobs/JobCard";
import { ApplicantPanel } from "../../components/employer/ApplicantPanel";
import { AppliedBadge } from "../../components/jobs/ApplyDrawer";
import { Button, Card, Container, EmptyState, Input, Skeleton, useToast } from "../../components/ui";

/** Draggable candidate card with its accessible "Move to..." menu. */
function ApplicantCard({
  app,
  onOpen,
  onMove,
}: {
  app: EmployerApplicantListItem;
  onOpen: () => void;
  onMove: (toStage: ApplicationStage) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: app.id });
  const allowedStages = APPLICATION_STAGE_ORDER.filter((s) => s !== app.stage && canTransition(app.stage, s));

  return (
    <div
      ref={setNodeRef}
      className={`relative rounded-[var(--radius-card)] border border-border bg-surface p-3 ${isDragging ? "opacity-40" : ""}`}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          className="mt-0.5 cursor-grab touch-none text-muted hover:text-foreground"
          aria-label={`Drag ${app.candidate.fullName}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen}>
          <span className="flex items-center gap-2">
            <CompanyLogo name={app.candidate.fullName} logoUrl={app.candidate.avatarUrl} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">{app.candidate.fullName}</span>
              <span className="block truncate text-xs text-muted">{app.candidate.headline || "—"}</span>
            </span>
          </span>
          <span className="mt-1 block text-xs text-muted">Applied {timeAgo(app.createdAt)}</span>
        </button>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`Move to… ${app.candidate.fullName} (choose target stage)`}
            className="rounded-[var(--radius-input)] border border-border px-2 py-1 text-xs text-muted hover:text-foreground"
            onClick={() => setMenuOpen((v) => !v)}
          >
            Move to…
          </button>
          {menuOpen && (
            <div role="menu" aria-label="Move to stage" className="absolute left-0 z-10 mt-1 w-36 rounded-[var(--radius-card)] border border-border bg-surface p-1 shadow-lg">
              {allowedStages.length === 0 ? (
                <p className="px-2 py-1.5 text-xs text-muted">No further moves ({APPLICATION_STAGE_LABELS[app.stage]} is final).</p>
              ) : (
                allowedStages.map((s) => (
                  <button
                    key={s}
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onMove(s);
                    }}
                    className="block w-full rounded-[var(--radius-input)] px-2 py-1.5 text-left text-sm text-foreground hover:bg-background"
                  >
                    {applicationStageLabel(s)}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <AppliedBadge stage={app.stage} />
      </div>
    </div>
  );
}

/**
 * One Kanban column: pages its own stage via useInfiniteQuery. The header
 * shows the server's exact stage count; "Load more" fetches the next page.
 */
function KanbanColumn({
  stage,
  jobId,
  search,
  activeId,
  loadedAppsRef,
  onOpen,
  onMove,
}: {
  stage: ApplicationStage;
  jobId: string;
  search: string;
  activeId: string | null;
  loadedAppsRef: React.RefObject<Map<string, EmployerApplicantListItem>>;
  onOpen: (id: string) => void;
  onMove: (app: EmployerApplicantListItem, to: ApplicationStage) => void;
}) {
  // Visible disable state: a column that is not a valid target for the
  // dragged card cannot receive a drop (dashed + dimmed styling below).
  const isDisabledTarget = activeId !== null && !canTransition(dragSourceStage ?? "submitted", stage);
  const { setNodeRef, isOver } = useDroppable({ id: stage, disabled: isDisabledTarget });

  const query = useEmployerApplicantsInfinite(jobId, stage);
  const pages = query.data?.pages ?? [];
  const exactCount = pages[0]?.stageCounts[stage] ?? 0;

  const apps = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const items = pages.flatMap((p) => p.items).filter((a) => a.stage === stage);
    if (needle) return items.filter((a) => a.candidate.fullName.toLowerCase().includes(needle));
    return items;
  }, [pages, stage, search]);

  // Register loaded apps so drag start/end can resolve the app by id.
  useEffect(() => {
    const map = loadedAppsRef.current;
    for (const a of pages.flatMap((p) => p.items)) map.set(a.id, a);
    return () => {
      for (const p of pages) for (const a of p.items) if (map.get(a.id) === a) map.delete(a.id);
    };
  }, [pages, loadedAppsRef]);

  const remaining = exactCount - apps.length;

  return (
    <div className="flex min-h-[280px] flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between px-1">
        <h3 className="text-sm font-semibold text-foreground">{APPLICATION_STAGE_LABELS[stage]}</h3>
        <span className="text-xs text-muted" title={`${exactCount} applicants in ${APPLICATION_STAGE_LABELS[stage]}`}>
          {exactCount}
        </span>
      </div>
      <div
        ref={setNodeRef}
        role="group"
        aria-label={`${APPLICATION_STAGE_LABELS[stage]} column`}
        className={`flex-1 space-y-2 rounded-[var(--radius-card)] border p-2 transition-colors ${
          isDisabledTarget
            ? "border-dashed border-border bg-background/40 opacity-60"
            : isOver
              ? "border-primary bg-primary/5"
              : "border-border bg-background"
        }`}
      >
        {apps.map((app) => (
          <ApplicantCard key={app.id} app={app} onOpen={() => onOpen(app.id)} onMove={(to) => onMove(app, to)} />
        ))}
        {apps.length === 0 && !query.isLoading && (
          <p className="px-2 py-6 text-center text-xs text-muted">
            {isDisabledTarget ? "Not allowed from here" : search.trim() ? "No matching applicants loaded" : "No applicants"}
          </p>
        )}
        {remaining > 0 && (
          <div className="pt-1">
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() => void query.fetchNextPage()}
              disabled={query.isFetchingNextPage}
            >
              {query.isFetchingNextPage ? "Loading…" : `Load ${Math.min(APPLICANT_PAGE_SIZE, remaining)} more of ${remaining}`}
            </Button>
          </div>
        )}
        {query.isError ? <p className="px-2 py-2 text-xs text-danger">Could not load this stage.</p> : null}
      </div>
    </div>
  );
}

// Module-level drag state (simple alternative to context for the overlay).
let dragSourceStage: ApplicationStage | null = null;
const activeAppStage = new Map<string, ApplicationStage>();

export default function PipelinePage() {
  const params = useParams<{ id: string }>();
  const jobId = params.id;
  const jobQuery = useEmployerJob(jobId);
  const job = jobQuery.data?.job;
  usePageTitle(job ? `Applicants - ${job.title}` : "Applicants");

  const [stageFilter, setStageFilter] = useState<ApplicationStage | null>(null);
  const [search, setSearch] = useState("");
  const [panelId, setPanelId] = useState<string | null>(null);
  const [dragActiveId, setDragActiveId] = useState<string | null>(null);
  const [noteDialog, setNoteDialog] = useState<{ appId: string; fullName: string; to: ApplicationStage } | null>(null);
  const [noteText, setNoteText] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const loadedAppsRef = useRef<Map<string, EmployerApplicantListItem>>(new Map());

  // All-stage paged query drives the mobile list + drag lookups; the desktop
  // columns run their own per-stage queries.
  const query = useEmployerApplicantsInfinite(jobId, stageFilter);
  const stageChange = useBoardStageChange();

  const applicants = useMemo(() => {
    const items = (query.data?.pages ?? []).flatMap((p) => p.items);
    if (!search.trim()) return items;
    const needle = search.trim().toLowerCase();
    return items.filter((a) => a.candidate.fullName.toLowerCase().includes(needle));
  }, [query.data, search]);

  // Keep the module-level id->stage registry fresh for drag handling.
  useEffect(() => {
    for (const app of applicants) activeAppStage.set(app.id, app.stage);
  }, [applicants]);

  const stageCounts = query.data?.pages[0]?.stageCounts ?? {};
  const total = query.data?.pages[0]?.total ?? 0;

  function findApp(id: string): EmployerApplicantListItem | undefined {
    const fromQuery = (query.data?.pages ?? []).flatMap((p) => p.items).find((a) => a.id === id);
    return fromQuery ?? loadedAppsRef.current.get(id);
  }

  function invalidateBoard() {
    void queryClient.invalidateQueries({ queryKey: ["employer-applicants", jobId] });
    void queryClient.invalidateQueries({ queryKey: ["employer-metrics"] });
  }

  async function move(app: EmployerApplicantListItem, to: ApplicationStage, note?: string) {
    const from = app.stage;
    if (!canTransition(from, to)) {
      toast({ title: "Not allowed", description: `Cannot move from ${APPLICATION_STAGE_LABELS[from]} to ${APPLICATION_STAGE_LABELS[to]}.`, tone: "error" });
      return;
    }
    if ((to === "hired" || to === "rejected") && note === undefined) {
      setNoteDialog({ appId: app.id, fullName: app.candidate.fullName, to });
      setNoteText("");
      return;
    }
    try {
      await stageChange.mutateAsync({ applicationId: app.id, toStage: to, fromStage: from, note });
      setAnnouncement(`${app.candidate.fullName} moved to ${APPLICATION_STAGE_LABELS[to]}.`);
      toast({ title: `${app.candidate.fullName} moved to ${APPLICATION_STAGE_LABELS[to]}`, tone: "success" });
    } catch (err) {
      toast({ title: "Move failed", description: (err as Error).message, tone: "error" });
    }
    invalidateBoard();
  }

  function onDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    const stage = activeAppStage.get(id) ?? null;
    dragSourceStage = stage;
    setDragActiveId(id);
    const app = findApp(id);
    if (app) setAnnouncement(`Dragging ${app.candidate.fullName}. Use the Move to menu to choose a stage, or drop on a column.`);
  }

  function onDragEnd(event: DragEndEvent) {
    const id = String(event.active.id);
    dragSourceStage = null;
    setDragActiveId(null);
    const overId = event.over?.id ? String(event.over.id) : null;
    const app = findApp(id);
    if (!overId || !app) return;
    const to = overId as ApplicationStage;
    if (!canTransition(app.stage, to)) {
      setAnnouncement(`Cannot move ${app.candidate.fullName} from ${APPLICATION_STAGE_LABELS[app.stage]} to ${APPLICATION_STAGE_LABELS[to]}.`);
      toast({ title: "Not allowed", description: `Cannot move from ${APPLICATION_STAGE_LABELS[app.stage]} to ${APPLICATION_STAGE_LABELS[to]}.`, tone: "error" });
      return;
    }
    void move(app, to);
  }

  function onDragCancel() {
    dragSourceStage = null;
    setDragActiveId(null);
  }

  if (jobQuery.isLoading) {
    return (
      <div className="py-6">
        <Container>
          <Skeleton className="h-10 w-64" />
          <div className="mt-6 grid gap-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-64 w-full" />
            ))}
          </div>
        </Container>
      </div>
    );
  }
  if (jobQuery.isError || !job) {
    return (
      <div className="py-10">
        <Container>
          <EmptyState
            title="Job not found"
            description={(jobQuery.error as Error)?.message ?? "This job does not exist or belongs to another company."}
          />
          <p className="mt-3">
            <Link to="/employer/jobs">
              <Button variant="secondary">Back to job posts</Button>
            </Link>
          </p>
        </Container>
      </div>
    );
  }

  const draggedApp = dragActiveId ? findApp(dragActiveId) ?? null : null;

  return (
    <div className="py-6">
      <Container>
        <nav className="mb-3 text-sm text-muted" aria-label="Breadcrumb">
          <Link to="/employer/jobs" className="hover:text-foreground">
            Job posts
          </Link>
          <span aria-hidden> / </span>
          <span className="text-foreground">{job.title}</span>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-foreground">{job.title}</h1>
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
            <Input
              aria-label="Search applicants by name"
              placeholder="Search by candidate name"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {/* Screen-reader announcements for drag and drop + async status. */}
        <p aria-live="polite" role="status" className="sr-only">
          {announcement}
        </p>

        {query.isError ? (
          <div className="mt-6">
            <EmptyState
              title="Could not load applicants"
              description={(query.error as Error).message}
            />
            <Button variant="secondary" size="sm" className="mt-4" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        ) : query.isLoading ? (
          <div className="mt-6 grid gap-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-64 w-full" />
            ))}
          </div>
        ) : total === 0 ? (
          <div className="mt-6">
            <EmptyState title="No applicants yet" description="Applications will appear here as candidates apply." />
          </div>
        ) : (
          <>
            {/* Mobile: stage tabs + list */}
            <div className="mt-4 lg:hidden">
              <div className="flex flex-wrap gap-2" aria-label="Filter by stage">
                <button
                  aria-pressed={stageFilter === null}
                  onClick={() => setStageFilter(null)}
                  className={`rounded-full border px-3 py-1.5 text-sm ${stageFilter === null ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted"}`}
                >
                  All ({total})
                </button>
                {APPLICATION_STAGE_ORDER.map((stage) => (
                  <button
                    key={stage}
                    aria-pressed={stageFilter === stage}
                    onClick={() => setStageFilter(stage)}
                    className={`rounded-full border px-3 py-1.5 text-sm ${stageFilter === stage ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted"}`}
                  >
                    {APPLICATION_STAGE_LABELS[stage]} ({stageCounts[stage] ?? 0})
                  </button>
                ))}
              </div>
              <div className="mt-4 space-y-2">
                {applicants.map((app) => (
                  <Card key={app.id} className="p-3">
                    <div className="flex items-center justify-between gap-2">
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setPanelId(app.id)}>
                        <span className="flex items-center gap-2">
                          <CompanyLogo name={app.candidate.fullName} logoUrl={app.candidate.avatarUrl} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-foreground">{app.candidate.fullName}</span>
                            <span className="block text-xs text-muted">Applied {timeAgo(app.createdAt)}</span>
                          </span>
                        </span>
                      </button>
                      <AppliedBadge stage={app.stage} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {APPLICATION_STAGE_ORDER.filter((s) => s !== app.stage && canTransition(app.stage, s)).map((s) => (
                        <Button
                          key={s}
                          size="sm"
                          variant="secondary"
                          onClick={() => void move(app, s)}
                          disabled={stageChange.isPending}
                        >
                          → {applicationStageLabel(s)}
                        </Button>
                      ))}
                    </div>
                  </Card>
                ))}
                {(() => {
                  const lastPage = query.data?.pages.at(-1);
                  const remaining = total - applicants.length;
                  if (remaining > 0 && lastPage && lastPage.page < lastPage.totalPages) {
                    return (
                      <Button
                        variant="secondary"
                        className="w-full"
                        onClick={() => void query.fetchNextPage()}
                        disabled={query.isFetchingNextPage}
                      >
                        {query.isFetchingNextPage ? "Loading…" : `Load more (${remaining} remaining)`}
                      </Button>
                    );
                  }
                  return null;
                })()}
              </div>
            </div>

            {/* Desktop Kanban: per-column infinite queries */}
            <div className="mt-6 hidden lg:block">
              <DndContext
                sensors={sensors}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onDragCancel={onDragCancel}
                accessibility={{
                  announcements: {
                    onDragStart: ({ active }) => `Picked up applicant ${String(active.id)}.`,
                    onDragOver: ({ over }) => (over ? `Over ${String(over.id)} column.` : "Over no column."),
                    onDragEnd: ({ over }) => (over ? `Dropped on ${String(over.id)}.` : "Drop cancelled."),
                    onDragCancel: () => "Drag cancelled.",
                  },
                }}
              >
                <div className="grid grid-cols-5 gap-3">
                  {APPLICATION_STAGE_ORDER.map((stage) => (
                    <KanbanColumn
                      key={stage}
                      stage={stage}
                      jobId={jobId!}
                      search={search}
                      activeId={dragActiveId}
                      loadedAppsRef={loadedAppsRef}
                      onOpen={setPanelId}
                      onMove={(app, to) => void move(app, to)}
                    />
                  ))}
                </div>
                <DragOverlay>
                  {draggedApp ? (
                    <div className="w-56 rounded-[var(--radius-card)] border border-primary bg-surface p-3 shadow-lg">
                      <p className="text-sm font-medium text-foreground">{draggedApp.candidate.fullName}</p>
                      <p className="text-xs text-muted">{APPLICATION_STAGE_LABELS[draggedApp.stage]}</p>
                    </div>
                  ) : null}
                </DragOverlay>
              </DndContext>
            </div>
          </>
        )}
      </Container>

      <ApplicantPanel
        applicationId={panelId ?? undefined}
        open={panelId !== null}
        onClose={() => setPanelId(null)}
        onChanged={() => invalidateBoard()}
      />

      {noteDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4" role="dialog" aria-label="Add stage note">
          <Card className="w-full max-w-sm p-4">
            <h2 className="text-lg font-semibold text-foreground">
              Move {noteDialog.fullName} to {APPLICATION_STAGE_LABELS[noteDialog.to]}
            </h2>
            <label htmlFor="move-note" className="mt-3 block text-sm text-muted">
              Internal note (optional)
            </label>
            <textarea
              id="move-note"
              rows={3}
              maxLength={1000}
              className="mt-1 w-full rounded-[var(--radius-input)] border border-border bg-surface px-3 py-2 text-sm text-foreground"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
            <div className="mt-3 flex gap-2">
              <Button
                onClick={() => {
                  const app = findApp(noteDialog.appId);
                  setNoteDialog(null);
                  if (app) void move(app, noteDialog.to, noteText || "");
                }}
                loading={stageChange.isPending}
              >
                Confirm
              </Button>
              <Button variant="secondary" onClick={() => setNoteDialog(null)}>
                Cancel
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
