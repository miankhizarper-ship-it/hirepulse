/**
 * /candidate/profile - edit profile with resume/avatar uploads (direct to
 * Cloudinary via signed params), skills tag input, completeness indicator.
 */
import { useState } from "react";
import { ExternalLink, FileText, X } from "lucide-react";
import { useMe, useUpdateProfile } from "../../hooks/useMe";
import { useApi } from "../../lib/api-context";
import { openPrivateResume, type ResumeOpenStatus } from "../../lib/resumeLink";
import { usePageTitle } from "../../hooks/usePageTitle";
import { profileCompleteness, profileFields } from "../../lib/profileCompleteness";
import { FileUpload } from "../../components/upload/FileUpload";
import { CompanyLogo } from "../../components/jobs/JobCard";
import { Badge, Button, Card, Container, ErrorState, Input, Skeleton, Textarea, useToast } from "../../components/ui";

const MAX_SKILLS = 20;
const MAX_SKILL_LEN = 30;
const MAX_SUMMARY = 1500;

export default function CandidateProfilePage() {
  usePageTitle("Your profile");
  const me = useMe();
  const update = useUpdateProfile();
  const api = useApi();
  const { toast: showToast } = useToast();

  const [fullName, setFullName] = useState<string | null>(null);
  const [headline, setHeadline] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [portfolioUrl, setPortfolioUrl] = useState<string | null>(null);
  const [skillInput, setSkillInput] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Local skills state is null until the user edits (avoids clobbering
  // Resume-open flow status (popup-blocker-safe open + live status).
  const [resumeStatus, setResumeStatus] = useState<ResumeOpenStatus | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  // server state after avatar/resume PATCH responses re-sync the query).
  const [skillsOverride, setSkillsOverride] = useState<string[] | null>(null);

  if (me.isLoading) {
    return (
      <div className="py-6">
        <Container className="max-w-2xl">
          <Skeleton className="h-24 w-full" />
          <div className="mt-6 space-y-4">
            <Skeleton className="h-64 w-full" />
          </div>
        </Container>
      </div>
    );
  }
  if (me.isError || !me.data) {
    return (
      <div className="py-10">
        <Container className="max-w-2xl">
          <ErrorState message={(me.error as Error).message ?? "Could not load your profile."} onRetry={() => void me.refetch()} />
        </Container>
      </div>
    );
  }

  const user = me.data.user;
  const fullNameValue = fullName ?? user.fullName;
  const headlineValue = headline ?? user.headline;
  const summaryValue = summary ?? user.experienceSummary;
  const portfolioValue = portfolioUrl ?? user.portfolioUrl;
  const skills = skillsOverride ?? (user.skills ?? []);
  const completeness = profileCompleteness(user);

  function addSkill() {
    const value = skillInput.trim().slice(0, MAX_SKILL_LEN);
    if (!value) return;
    const current = skills;
    if (current.length >= MAX_SKILLS || current.includes(value)) return;
    setSkillsOverride([...current, value]);
    setSkillInput("");
  }

  function removeSkill(skill: string) {
    setSkillsOverride(skills.filter((s) => s !== skill));
  }

  async function save(patch: Record<string, unknown>, successMessage: string) {
    setFieldErrors({});
    try {
      await update.mutateAsync(patch);
      // Clear local overrides so UI re-syncs with the server response.
      if ("fullName" in patch) setFullName(null);
      if ("headline" in patch) setHeadline(null);
      if ("experienceSummary" in patch) setSummary(null);
      if ("portfolioUrl" in patch) setPortfolioUrl(null);
      if ("skills" in patch) setSkillsOverride(null);
      showToast({ title: successMessage, tone: "success" });
    } catch (err) {
      const e = err as { message?: string; details?: { fieldErrors?: Record<string, string[]> } };
      const fieldErrors = e.details?.fieldErrors ?? {};
      const mapped: Record<string, string> = {};
      for (const [field, messages] of Object.entries(fieldErrors)) {
        if (Array.isArray(messages) && messages[0]) mapped[field] = messages[0];
      }
      setFieldErrors(mapped);
      showToast({ title: "Could not save", description: e.message ?? "Check the highlighted fields.", tone: "error" });
    }
  }

  return (
    <div className="py-6">
      <Container className="max-w-2xl">
        <h1 className="text-2xl font-bold text-foreground">Your profile</h1>

        {/* Completeness */}
        <Card className="mt-4 p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium text-foreground">Profile completeness</span>
            <span className="text-muted">{completeness}%</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-border" role="progressbar" aria-label="Profile completeness" aria-valuenow={completeness} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primary transition-[width]" style={{ width: `${completeness}%` }} />
          </div>
          <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            {profileFields(user).map((f) => (
              <span key={f.key} className={f.filled ? "text-accent" : "text-muted"}>
                {f.filled ? "✓" : "○"} {f.label}
              </span>
            ))}
          </p>
        </Card>

        {/* Identity */}
        <Card className="mt-4 p-5">
          <div className="flex items-center gap-4">
            <CompanyLogo name={user.fullName || "?"} logoUrl={user.avatarUrl} size="lg" />
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-foreground">{user.fullName}</h2>
              <p className="text-sm text-muted">{user.email}</p>
            </div>
          </div>

          <div className="mt-5 grid gap-4">
            <div>
              <label htmlFor="fullName" className="mb-1.5 block text-sm font-medium text-foreground">
                Full name
              </label>
              <Input
                id="fullName"
                value={fullNameValue}
                onChange={(e) => setFullName(e.target.value)}
                aria-invalid={Boolean(fieldErrors.fullName)}
              />
              {fieldErrors.fullName && <p className="mt-1 text-xs text-danger">{fieldErrors.fullName}</p>}
            </div>
            <div>
              <label htmlFor="headline" className="mb-1.5 block text-sm font-medium text-foreground">
                Headline
              </label>
              <Input
                id="headline"
                value={headlineValue}
                placeholder="e.g. Frontend engineer who loves design systems"
                onChange={(e) => setHeadline(e.target.value)}
                aria-invalid={Boolean(fieldErrors.headline)}
              />
              {fieldErrors.headline && <p className="mt-1 text-xs text-danger">{fieldErrors.headline}</p>}
            </div>

            {/* Skills tag input (read-only list; add/remove saves via PATCH) */}
            <div>
              <span className="mb-1.5 block text-sm font-medium text-foreground">
                Skills <span className="text-muted">({skills.length}/{MAX_SKILLS})</span>
              </span>
              <div className="flex flex-wrap gap-2">
                {skills.map((skill) => (
                  <Badge key={skill} tone="neutral" className="inline-flex items-center gap-1">
                    {skill}
                    <button
                      type="button"
                      aria-label={`Remove skill ${skill}`}
                      className="text-muted hover:text-danger"
                      onClick={() => removeSkill(skill)}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </Badge>
                ))}
                {skills.length === 0 && <span className="text-xs text-muted">No skills added yet.</span>}
              </div>
              <div className="mt-2 flex gap-2">
                <Input
                  value={skillInput}
                  maxLength={MAX_SKILL_LEN}
                  placeholder={`Add a skill (max ${MAX_SKILL_LEN} chars)`}
                  aria-label="New skill"
                  onChange={(e) => setSkillInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addSkill();
                    }
                  }}
                />
                <Button type="button" variant="secondary" disabled={skills.length >= MAX_SKILLS || !skillInput.trim()}>
                  Add
                </Button>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="summary" className="text-sm font-medium text-foreground">
                  Experience summary
                </label>
                <span className="text-xs text-muted">{summaryValue.length}/{MAX_SUMMARY}</span>
              </div>
              <Textarea
                id="summary"
                rows={5}
                value={summaryValue}
                onChange={(e) => setSummary(e.target.value)}
                aria-invalid={Boolean(fieldErrors.experienceSummary)}
              />
              {fieldErrors.experienceSummary && <p className="mt-1 text-xs text-danger">{fieldErrors.experienceSummary}</p>}
            </div>

            <div>
              <label htmlFor="portfolioUrl" className="mb-1.5 block text-sm font-medium text-foreground">
                Portfolio URL
              </label>
              <Input
                id="portfolioUrl"
                type="url"
                value={portfolioValue}
                placeholder="https://your-portfolio.example.com"
                onChange={(e) => setPortfolioUrl(e.target.value)}
                aria-invalid={Boolean(fieldErrors.portfolioUrl)}
              />
              {fieldErrors.portfolioUrl && <p className="mt-1 text-xs text-danger">{fieldErrors.portfolioUrl}</p>}
            </div>

            <Button
              className="justify-self-start"
              loading={update.isPending}
              onClick={() =>
                void save(
                  {
                    fullName: fullNameValue,
                    headline: headlineValue,
                    experienceSummary: summaryValue,
                    portfolioUrl: portfolioValue,
                    skills,
                  },
                  "Profile saved",
                )
              }
            >
              Save changes
            </Button>
          </div>
        </Card>

        {/* Resume - private Cloudinary asset + optional external link */}
        <Card className="mt-4 p-5">
          <h2 className="text-lg font-semibold text-foreground">Resume</h2>
          {user.resumeAsset ? (
            <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-foreground">
              <FileText className="size-4 text-primary" aria-hidden />
              Private resume: {user.resumeAsset.originalFilename}
              <span className="inline-flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void openPrivateResume(api, "/api/me/resume-link", {
                      onStatus: (st, msg) => {
                        setResumeStatus(st);
                        setResumeError(st === "error" ? (msg ?? null) : null);
                      },
                    })
                  }
                >
                  {resumeStatus === "opening" ? "Opening resume…" : "Open resume"}
                </Button>
                {resumeError && (
                  <span role="alert" className="text-xs text-danger">
                    {resumeError}
                  </span>
                )}
              </span>
            </p>
          ) : (
            <p className="mt-2 text-sm text-muted">No uploaded resume yet - add one to apply for jobs.</p>
          )}
          {user.resumeUrl && (
            <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-foreground">
              <ExternalLink className="size-3.5 text-primary" aria-hidden />
              <a href={user.resumeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                External resume link
              </a>
            </p>
          )}
          {!user.resumeAsset && !user.resumeUrl && (
            <p className="mt-2 text-sm text-muted">No resume yet - add one to apply for jobs.</p>
          )}
          <div className="mt-3">
            <FileUpload
              purpose="resume"
              label="Resume PDF (max 5 MB)"
              onUploaded={(result, file) =>
                void save(
                  {
                    resumeAsset: {
                      publicId: result.publicId,
                      format: file.name.split(".").pop()?.toLowerCase() ?? "pdf",
                      bytes: result.bytes,
                      originalFilename: file.name,
                    },
                  },
                  "Resume updated",
                )
              }
            />
          </div>
          {(user.resumeAsset || user.resumeUrl) && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => void save({ resumeAsset: null, resumeUrl: "" }, "Resume removed")}
            >
              Remove resume
            </Button>
          )}
        </Card>

        {/* Avatar */}
        <Card className="mt-4 p-5">
          <h2 className="text-lg font-semibold text-foreground">Avatar</h2>
          <p className="mt-1 text-xs text-muted">JPG, PNG or WebP, max 2 MB.</p>
          <div className="mt-3">
            <FileUpload
              purpose="avatar"
              label="Avatar image (max 2 MB)"
              onUploaded={(result) => void save({ avatarUrl: result.secureUrl }, "Avatar updated")}
            />
          </div>
        </Card>
      </Container>
    </div>
  );
}
