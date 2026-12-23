/**
 * /employer/company - create or edit the employer's single company.
 * Other employer pages redirect here while no company exists (see
 * EmployerGate). Logo uploads go directly to Cloudinary via signed params.
 */
import { useEffect, useState } from "react";
import { BadgeCheck, ShieldQuestion } from "lucide-react";
import type { CompanyInput } from "@hirepulse/shared";
import { useCreateCompany, useEmployerCompany, useUpdateCompany } from "../../hooks/useEmployer";
import { useCompanySuspended } from "../../components/employer/SuspensionBanner";
import { usePageTitle } from "../../hooks/usePageTitle";
import { FileUpload } from "../../components/upload/FileUpload";
import { CompanyLogo } from "../../components/jobs/JobCard";
import { Badge, Button, Card, Container, ErrorState, Input, Skeleton, Textarea, useToast } from "../../components/ui";

export default function CompanyPage() {
  usePageTitle("Company");
  const companyQuery = useEmployerCompany();
  const create = useCreateCompany();
  const update = useUpdateCompany();
  const { toast: showToast } = useToast();

  const [name, setName] = useState<string | null>(null);
  const [website, setWebsite] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [location, setLocation] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const company = companyQuery.data?.company ?? null;

  useEffect(() => {
    if (!company) return;
    setName(null);
    setWebsite(null);
    setDescription(null);
    setLocation(null);
  }, [company?.id]);

  if (companyQuery.isLoading) {
    return (
      <div className="py-6">
        <Container className="max-w-2xl">
          <Skeleton className="h-10 w-48" />
          <div className="mt-6 space-y-4">
            <Skeleton className="h-72 w-full" />
          </div>
        </Container>
      </div>
    );
  }
  if (companyQuery.isError) {
    return (
      <div className="py-10">
        <Container className="max-w-2xl">
          <ErrorState message={(companyQuery.error as Error).message} onRetry={() => void companyQuery.refetch()} />
        </Container>
      </div>
    );
  }

  const { suspended } = useCompanySuspended();
  const nameValue = name ?? company?.name ?? "";
  const websiteValue = website ?? company?.website ?? "";
  const descriptionValue = description ?? company?.description ?? "";
  const locationValue = location ?? company?.location ?? "";
  const saving = create.isPending || update.isPending;

  async function save() {
    setFieldErrors({});
    const payload: CompanyInput = {
      name: nameValue,
      website: websiteValue,
      description: descriptionValue,
      location: locationValue,
    };
    try {
      if (company) {
        await update.mutateAsync(payload);
        showToast({ title: "Company saved", tone: "success" });
      } else {
        await create.mutateAsync(payload);
        showToast({ title: "Company created", description: "You can post jobs now.", tone: "success" });
      }
    } catch (err) {
      const e = err as { message?: string };
      showToast({ title: "Could not save", description: e.message ?? "Check the fields and try again.", tone: "error" });
    }
  }

  return (
    <div className="py-6">
      <Container className="max-w-2xl">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-bold text-foreground">{company ? "Company profile" : "Set up your company"}</h1>
          {company && (
            <Badge tone={company.isVerified ? "accent" : "warning"} className="inline-flex items-center gap-1">
              {company.isVerified ? (
                <>
                  <BadgeCheck className="size-3.5" aria-hidden /> Verified
                </>
              ) : (
                <>
                  <ShieldQuestion className="size-3.5" aria-hidden /> Not verified yet
                </>
              )}
            </Badge>
          )}
        </div>
        {!company && (
          <p className="mt-2 text-sm text-muted">
            Create your company profile first - it appears on every job you post.
          </p>
        )}
        {company && !company.isVerified && (
          <p className="mt-2 rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
            Your company is not verified yet. Verified companies get faster job approval - verification is handled by the HirePulse team.
          </p>
        )}

        <Card className="mt-5 p-5">
          <div className="flex items-center gap-4">
            <CompanyLogo name={nameValue || "?"} logoUrl={company?.logoUrl ?? ""} size="lg" />
            <div className="min-w-0 text-sm text-muted">
              {company?.logoUrl ? "Current logo" : "No logo yet"} - JPG, PNG or WebP, max 2 MB.
            </div>
          </div>
          <div className="mt-4">
            <FileUpload
              purpose="company_logo"
              label="Logo image (max 2 MB)"
              onUploaded={(result) => {
                if (company) {
                  void update
                    .mutateAsync({ name: nameValue, website: websiteValue, description: descriptionValue, location: locationValue, logoUrl: result.secureUrl })
                    .then(() => showToast({ title: "Logo updated", tone: "success" }))
                    .catch((e: { message?: string }) => showToast({ title: "Could not save logo", description: e.message, tone: "error" }));
                }
              }}
            />
            {!company && (
              <p className="text-xs text-muted">Create the company first, then upload a logo.</p>
            )}
          </div>

          <div className="mt-5 grid gap-4">
            <div>
              <label htmlFor="company-name" className="mb-1.5 block text-sm font-medium text-foreground">
                Company name <span className="text-danger">*</span>
              </label>
              <Input id="company-name" value={nameValue} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(fieldErrors.name)} />
              {fieldErrors.name && <p className="mt-1 text-xs text-danger">{fieldErrors.name}</p>}
            </div>
            <div>
              <label htmlFor="company-website" className="mb-1.5 block text-sm font-medium text-foreground">
                Website
              </label>
              <Input id="company-website" type="url" placeholder="https://company.example.com" value={websiteValue} onChange={(e) => setWebsite(e.target.value)} />
            </div>
            <div>
              <label htmlFor="company-location" className="mb-1.5 block text-sm font-medium text-foreground">
                Location
              </label>
              <Input id="company-location" placeholder="e.g. Berlin, Germany" value={locationValue} onChange={(e) => setLocation(e.target.value)} />
            </div>
            <div>
              <label htmlFor="company-description" className="mb-1.5 block text-sm font-medium text-foreground">
                Description
              </label>
              <Textarea id="company-description" rows={5} placeholder="What does your company do?" value={descriptionValue} onChange={(e) => setDescription(e.target.value)} />
              <p className="mt-1 text-xs text-muted">{descriptionValue.length}/3000</p>
            </div>
            <Button className="justify-self-start" loading={saving} disabled={suspended} onClick={() => void save()}>
              {company ? "Save changes" : "Create company"}
            </Button>
          </div>
        </Card>
      </Container>
    </div>
  );
}
