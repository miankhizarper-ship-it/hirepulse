/**
 * ApplicantPanel: right-side panel (full-screen sheet on mobile) with the
 * candidate profile, cover note, links, contact email, stage history,
 * internal notes ("Only visible to your team") and stage action buttons.
 * Native <dialog> gives focus trapping + Escape close.
 */
import { useEffect, useRef, useState } from "react";import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileText, Mail, X } from "lucide-react";
import {
  APPLICATION_STAGE_ORDER,
  applicationStageLabel,
  canTransition,
  type ApplicationStage,
  type EmployerApplicantDetail,
} from "@hirepulse/shared";
import { useAddNote, useStageChange } from "../../hooks/useEmployer";
import { useApi } from "../../lib/api-context";
import { openPrivateResume, type ResumeOpenStatus } from "../../lib/resumeLink";

/**
 * Resume-open button with popup-blocker-safe flow and live status
 * (Phase 6B STEP 6). The tab is opened synchronously on click, then
 * navigated to the short-lived link; failures surface as inline text.
 */
function ResumeOpenButton({ path }: { path: string }) {
  const api = useApi();
  const [status, setStatus] = useState<ResumeOpenStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() =>
          void openPrivateResume(api, path, {
            onStatus: (st, msg) => {
              setStatus(st);
              setError(st === "error" ? (msg ?? null) : null);
            },
          })
        }
      >
        <FileText className="size-3.5" aria-hidden /> {status === "opening" ? "opening…" : "open"}
      </Button>
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </span>
  );
}
import { CompanyLogo } from "../jobs/JobCard";
import { AppliedBadge } from "../jobs/ApplyDrawer";
import { Button, Card, Input, Skeleton, Textarea, useToast } from "../ui";

interface ApplicantPanelProps {
  applicationId: string | undefined;
  open: boolean;
  onClose: () => void;
  /** Called when the stage changed so the board can refresh. */
  onChanged: () => void;
}

export function ApplicantPanel({ applicationId, open, onClose, onChanged }: ApplicantPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteDialogFor, setNoteDialogFor] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  const { toast } = useToast();

  const query = useQueryApplicant(applicationId, open);
  const stageChange = useStageChange(applicationId);
  const addNote = useAddNote(applicationId);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  async function changeStage(toStage: string, withNote?: string) {
    try {
      await stageChange.mutateAsync({ toStage, fromStage: app?.stage, note: withNote });
      toast({ title: `Moved to ${applicationStageLabel(toStage as ApplicationStage)}`, tone: "success" });
      setNoteDialogFor(null);
      onChanged();
    } catch (err) {
      toast({ title: "Could not change stage", description: (err as Error).message, tone: "error" });
    }
  }

  async function submitNote() {
    if (!noteDraft.trim()) return;
    try {
      await addNote.mutateAsync(noteDraft.trim());
      setNoteDraft("");
      toast({ title: "Note added", tone: "success" });
    } catch (err) {
      toast({ title: "Could not add note", description: (err as Error).message, tone: "error" });
    }
  }

  const app = query.data?.application;

  return (
    <dialog
      ref={dialogRef}
      aria-label="Applicant details"
      className="fixed inset-y-0 right-0 m-0 ml-auto h-dvh w-full max-w-lg rounded-none border-l border-border bg-surface p-0 backdrop:bg-foreground/50"
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-border p-4">
          <div className="min-w-0">
            {app ? (
              <>
                <h2 className="text-lg font-semibold text-foreground">{app.candidate.fullName}</h2>
                <p className="text-sm text-muted">{app.jobTitle}</p>
              </>
            ) : (
              <Skeleton className="h-6 w-40" />
            )}
          </div>
          <button type="button" aria-label="Close panel" onClick={onClose} className="text-muted hover:text-foreground">
            <X className="size-5" aria-hidden />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4">
          {query.isError ? (
            <p role="alert" className="text-sm text-danger">
              Could not load this applicant. {(query.error as Error).message}
            </p>
          ) : !app ? (
            <div className="space-y-4">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : (
            <div className="space-y-4">
              {/* Candidate profile */}
              <Card className="p-4">
                <div className="flex items-start gap-3">
                  <CompanyLogo name={app.candidate.fullName} logoUrl={app.candidate.avatarUrl} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">{app.candidate.fullName}</span>
                      <AppliedBadge stage={app.stage} />
                    </div>
                    <p className="mt-0.5 text-sm text-muted">{app.candidate.headline || "No headline"}</p>
                    <a href={`mailto:${app.candidate.email}`} className="mt-1 inline-flex items-center gap-1 text-sm text-primary hover:underline">
                      <Mail className="size-3.5" aria-hidden /> {app.candidate.email}
                    </a>
                  </div>
                </div>
                {app.candidate.skills.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {app.candidate.skills.map((skill) => (
                      <span key={skill} className="rounded-full border border-border px-2 py-0.5 text-xs text-muted">
                        {skill}
                      </span>
                    ))}
                  </div>
                )}
                {app.candidate.experienceSummary && (
                  <p className="mt-3 text-sm leading-relaxed text-foreground/90">{app.candidate.experienceSummary}</p>
                )}
                <dl className="mt-3 space-y-1.5 text-sm">
                  {app.candidate.portfolioUrl && (
                    <div>
                      <dt className="inline text-muted">Portfolio: </dt>
                      <dd className="inline">
                        <a href={app.candidate.portfolioUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                          open <ExternalLink className="size-3.5" aria-hidden />
                        </a>
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="inline text-muted">Resume: </dt>
                    <dd className="inline">
                      {app.applicationResumeAsset ? (
                        <ResumeOpenButton path={`/api/employer/applications/${app.id}/resume-link`} />
                      ) : app.candidate.resumeUrl || app.applicationResumeUrl ? (
                        <a
                          href={app.candidate.resumeUrl || app.applicationResumeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          <FileText className="size-3.5" aria-hidden /> open <ExternalLink className="size-3.5" aria-hidden />
                        </a>
                      ) : (
                        <span className="text-muted">not attached</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </Card>

              {/* Cover note */}
              <Card className="p-4">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Cover note</h3>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-foreground/90">{app.coverNote}</p>
              </Card>

              {/* Stage actions */}
              <Card className="p-4">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Move to stage</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {APPLICATION_STAGE_ORDER.filter((s) => s !== app.stage).map((s) => {
                    const allowed = canTransition(app.stage, s);
                    return (
                      <Button
                        key={s}
                        size="sm"
                        variant="secondary"
                        disabled={!allowed || stageChange.isPending}
                        aria-disabled={!allowed}
                        title={allowed ? `Move to ${applicationStageLabel(s)}` : "Not an allowed move"}
                        onClick={() => {
                          if (!allowed) return;
                          if (s === "hired" || s === "rejected") {
                            setNoteDialogFor(s);
                            setNoteText("");
                          } else {
                            void changeStage(s);
                          }
                        }}
                      >
                        {applicationStageLabel(s)}
                      </Button>
                    );
                  })}
                </div>
                {noteDialogFor && (
                  <div role="dialog" aria-label={`Add note when moving to ${noteDialogFor}`} className="mt-3 rounded-[var(--radius-card)] border border-border bg-background p-3">
                    <label htmlFor="stage-note" className="text-sm font-medium text-foreground">
                      Note for moving to {applicationStageLabel(noteDialogFor as ApplicationStage)} <span className="text-muted">(optional, internal)</span>
                    </label>
                    <Textarea id="stage-note" rows={3} className="mt-1.5" maxLength={1000} value={noteText} onChange={(e) => setNoteText(e.target.value)} />
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" onClick={() => void changeStage(noteDialogFor, noteText || undefined)} loading={stageChange.isPending}>
                        Confirm move
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setNoteDialogFor(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </Card>

              {/* Stage history */}
              <Card className="p-4">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Stage history</h3>
                <ol className="mt-2 flex flex-col">
                  {app.events.map((event, i) => (
                    <li key={event.id} className="relative flex gap-3 pb-4 last:pb-0">
                      {i < app.events.length - 1 && <span aria-hidden className="absolute left-[7px] top-4 h-[calc(100%-1rem)] w-px bg-border" />}
                      <span className={`mt-1 inline-flex size-4 shrink-0 items-center justify-center rounded-full border ${i === app.events.length - 1 ? "border-primary bg-primary" : "border-border bg-surface"}`}>
                        {i === app.events.length - 1 && <span className="size-1.5 rounded-full bg-white" />}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">
                          {event.fromStage
                            ? `${applicationStageLabel(event.fromStage)} → ${applicationStageLabel(event.toStage)}`
                            : applicationStageLabel(event.toStage)}
                        </p>
                        {event.note && <p className="mt-0.5 text-sm text-muted">{event.note}</p>}
                        <p className="mt-0.5 text-xs text-muted">
                          {new Date(event.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Card>

              {/* Internal notes */}
              <Card className="p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Internal notes</h3>
                  <span className="text-xs text-muted">Only visible to your team</span>
                </div>
                <div className="mt-3 space-y-3">
                  {app.notes.length === 0 && <p className="text-sm text-muted">No notes yet.</p>}
                  {app.notes.map((note) => (
                    <div key={note.id} className="rounded-[var(--radius-card)] border border-border bg-background p-3">
                      <p className="whitespace-pre-line text-sm text-foreground/90">{note.text}</p>
                      <p className="mt-1 text-xs text-muted">
                        {new Date(note.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex gap-2">
                  <Input
                    value={noteDraft}
                    maxLength={2000}
                    placeholder="Add an internal note"
                    aria-label="New internal note"
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submitNote();
                    }}
                  />
                  <Button type="button" variant="secondary" loading={addNote.isPending} disabled={!noteDraft.trim()} onClick={() => void submitNote()}>
                    Add
                  </Button>
                </div>
              </Card>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

function useQueryApplicant(id: string | undefined, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: ["employer-application", id],
    queryFn: () => api.get<{ application: EmployerApplicantDetail }>(`/api/employer/applications/${id}`),
    enabled: Boolean(id) && enabled,
    retry: false,
  });
}
