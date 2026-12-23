/**
 * ApplyDrawer: right-side drawer (full-screen sheet on mobile) with the
 * application form. Native <dialog> gives us focus trapping and Escape
 * handling; we intercept Escape to confirm discarding a dirty form.
 * Form: react-hook-form + the shared ApplyInputSchema via zodResolver.
 */
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link } from "react-router";
import { CheckCircle2, X } from "lucide-react";
import { ApplyInputSchema, type ApplyInput, type PublicJob } from "@hirepulse/shared";
import { useApply } from "../../hooks/useApplications";
import { formatSalary } from "../../lib/format";
import { FileUpload } from "../upload/FileUpload";
import { Badge, Button, Input, Textarea, useToast } from "../ui";

type ResumeChoice = "profile" | "upload" | "link";

interface ApplyDrawerProps {
  job: PublicJob;
  open: boolean;
  onClose: () => void;
  /** True when the profile has a resume (private asset or external link). */
  profileHasResume: boolean;
  /** When the flow finishes successfully (drawer switches to success state). */
  onApplied: () => void;
}

export function ApplyDrawer({ job, open, onClose, profileHasResume, onApplied }: ApplyDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [resumeChoice, setResumeChoice] = useState<ResumeChoice>(profileHasResume ? "profile" : "link");
  /** Private asset reference captured from the direct Cloudinary upload. */
  const [uploadedAsset, setUploadedAsset] = useState<{ publicId: string; format: string; bytes: number; originalFilename: string } | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const { toast } = useToast();

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isDirty, isSubmitting },
    reset,
  } = useForm<ApplyInput>({
    resolver: zodResolver(ApplyInputSchema),
    defaultValues: { coverNote: "", portfolioUrl: "" },
  });

  const coverNote = watch("coverNote") ?? "";
  const apply = useApply(job.id);

  // Open/close the native dialog.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // Escape while dirty -> confirm discard (native dialog emits "cancel").
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onCancel = (e: Event) => {
      if (isDirty && !success && !window.confirm("Discard your application draft?")) {
        e.preventDefault();
      }
    };
    dialog.addEventListener("cancel", onCancel);
    return () => dialog.removeEventListener("cancel", onCancel);
  }, [isDirty, success]);

  function close() {
    reset();
    setServerError(null);
    setSuccess(false);
    setUploadedAsset(null);
    setResumeChoice(profileHasResume ? "profile" : "link");
    onClose();
  }

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    const payload: ApplyInput = { ...values };
    if (resumeChoice === "profile") {
      // server falls back to the profile resumeAsset / external link
      delete payload.resumeUrl;
      delete payload.resumeAsset;
    } else if (resumeChoice === "upload") {
      // private asset snapshot; never a URL
      payload.resumeAsset = uploadedAsset ?? undefined;
      delete payload.resumeUrl;
    } // "link": values.resumeUrl as typed (external https link)
    try {
      await apply.mutateAsync(payload);
      setSuccess(true);
      onApplied();
      toast({ title: "Application submitted", description: `You applied to ${job.title}.`, tone: "success" });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      setServerError(e.message ?? "Could not submit your application.");
    }
  });

  const busy = isSubmitting || apply.isPending;
  const linkResume = resumeChoice === "link";

  return (
    <dialog
      ref={dialogRef}
      aria-label={`Apply to ${job.title}`}
      className="fixed inset-y-0 right-0 m-0 ml-auto h-dvh w-full max-w-lg rounded-none border-l border-border bg-surface p-0 backdrop:bg-foreground/50"
      onClick={(e) => {
        // Click on the backdrop (the dialog itself) closes - with discard guard.
        if (e.target === dialogRef.current && isDirty && !success) {
          if (!window.confirm("Discard your application draft?")) return;
        }
        if (e.target === dialogRef.current) close();
      }}
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-border p-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-foreground">Apply to {job.title}</h2>
            <p className="mt-0.5 text-sm text-muted">
              {job.company.name} · {formatSalary(job.salary)} · {job.location}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={close} className="text-muted hover:text-foreground">
            <X className="size-5" aria-hidden />
          </button>
        </header>

        {success ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <CheckCircle2 className="size-10 text-accent" aria-hidden />
            <h3 className="text-xl font-semibold text-foreground">Application sent!</h3>
            <p className="max-w-xs text-sm text-muted">
              {job.company.name} received your application. You can track its status in My Applications.
            </p>
            <div className="mt-2 flex gap-2">
              <Link to="/candidate/applications" onClick={close}>
                <Button variant="secondary">My Applications</Button>
              </Link>
              <Button onClick={close}>Back to job</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
            {serverError && (
              <div role="alert" className="rounded-[var(--radius-card)] border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-foreground">
                {serverError}
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="coverNote" className="text-sm font-medium text-foreground">
                  Cover note <span className="text-danger">*</span>
                </label>
                <span aria-live="polite" className={`text-xs ${coverNote.trim().length < 20 ? "text-warning" : "text-muted"}`}>
                  {coverNote.trim().length}/2000 (min 20)
                </span>
              </div>
              <Textarea
                id="coverNote"
                rows={7}
                placeholder="Why are you a great fit for this role?"
                aria-invalid={Boolean(errors.coverNote)}
                {...register("coverNote")}
              />
              {errors.coverNote && (
                <p className="mt-1 text-xs text-danger">{errors.coverNote.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="portfolioUrl" className="mb-1.5 block text-sm font-medium text-foreground">
                Portfolio URL <span className="text-muted">(optional)</span>
              </label>
              <Input
                id="portfolioUrl"
                type="url"
                placeholder="https://your-portfolio.example.com"
                aria-invalid={Boolean(errors.portfolioUrl)}
                {...register("portfolioUrl")}
              />
              {errors.portfolioUrl && (
                <p className="mt-1 text-xs text-danger">{errors.portfolioUrl.message}</p>
              )}
            </div>

            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-foreground">Resume <span className="text-danger">*</span></legend>
              <div className="flex gap-2" role="radiogroup" aria-label="Resume source">
                {profileHasResume && (
                  <Button
                    type="button"
                    size="sm"
                    variant={resumeChoice === "profile" ? "primary" : "secondary"}
                    aria-pressed={resumeChoice === "profile"}
                    onClick={() => setResumeChoice("profile")}
                  >
                    Use profile resume
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant={resumeChoice === "upload" ? "primary" : "secondary"}
                  aria-pressed={resumeChoice === "upload"}
                  onClick={() => setResumeChoice("upload")}
                >
                  Upload PDF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={resumeChoice === "link" ? "primary" : "secondary"}
                  aria-pressed={resumeChoice === "link"}
                  onClick={() => setResumeChoice("link")}
                >
                  Paste a link
                </Button>
              </div>

              <div className="mt-3">
                {resumeChoice === "profile" && (
                  <p className="flex items-center gap-1.5 text-sm text-muted">
                    <CheckCircle2 className="size-4 text-accent" aria-hidden />
                    Your profile resume will be attached.
                  </p>
                )}
                {resumeChoice === "upload" && (
                  <div>
                    <FileUpload
                      purpose="resume"
                      label="Resume PDF (max 5 MB)"
                      onUploaded={(result, file) =>
                        setUploadedAsset({
                          publicId: result.publicId,
                          format: file.name.split(".").pop()?.toLowerCase() ?? "pdf",
                          bytes: result.bytes,
                          originalFilename: file.name,
                        })
                      }
                    />
                    {!uploadedAsset && (
                      <p className="text-xs text-muted">The Submit button stays disabled until the upload finishes.</p>
                    )}
                  </div>
                )}
                {linkResume && (
                  <div>
                    <Input
                      type="url"
                      placeholder="https://example.com/your-resume.pdf"
                      aria-label="Resume URL"
                      aria-invalid={Boolean(errors.resumeUrl)}
                      {...register("resumeUrl")}
                    />
                    {errors.resumeUrl && <p className="mt-1 text-xs text-danger">{errors.resumeUrl.message}</p>}
                  </div>
                )}
              </div>
            </fieldset>

            <p className="rounded-[var(--radius-card)] border border-border bg-background px-3 py-2 text-xs text-muted">
              Your profile, email and resume will be shared with this employer.
            </p>

            <div className="mt-auto flex gap-2 border-t border-border pt-4">
              <Button type="submit" className="flex-1" disabled={busy || (resumeChoice === "upload" && !uploadedAsset) || (resumeChoice === "profile" && !profileHasResume)}>
                {busy ? "Submitting…" : "Submit application"}
              </Button>
              <Button type="button" variant="secondary" onClick={close}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}

export function AppliedBadge({ stage }: { stage: string }) {
  return <Badge tone={`stage-${stage}` as "stage-submitted"}>{stage}</Badge>;
}
