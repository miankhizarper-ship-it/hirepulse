/**
 * Reusable FileUpload: drag-and-drop + click, client-side type/size
 * validation, XHR progress bar, cancel, error + retry, accessible
 * (keyboard-activatable, aria-live status).
 */
import { useRef, useState } from "react";
import { CloudUpload, FileText, Loader2, X } from "lucide-react";
type FilePurpose = "resume" | "avatar" | "company_logo";

import { useApi } from "../../lib/api-context";
import { uploadToCloudinary, validateUploadFile, type UploadHandle } from "../../lib/upload";
import { Button } from "../ui";

type Status = "idle" | "uploading" | "error" | "done";

interface FileUploadProps {
  purpose: FilePurpose;
  /** Fired with the upload result + picked file on success (resume needs the asset reference). */
  onUploaded: (result: import("../../lib/upload").UploadResult, file: File) => void;
  label: string;
}

const ACCEPT: Record<FilePurpose, string> = { resume: ".pdf,application/pdf", avatar: ".jpg,.jpeg,.png,.webp", company_logo: ".jpg,.jpeg,.png,.webp" };

export function FileUpload({ purpose, onUploaded, label }: FileUploadProps) {
  const api = useApi();
  const inputRef = useRef<HTMLInputElement>(null);
  const handleRef = useRef<UploadHandle | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  async function start(file: File) {
    setError(null);
    setStatus("uploading");
    setProgress(0);
    try {
      const sign = await api.post<{ purpose?: string } & Record<string, unknown>>(
        "/api/uploads/sign",
        { purpose },
        { auth: "protected" },
      ) as unknown as import("@hirepulse/shared").UploadSignResponse & { purpose?: string };

      const invalid = validateUploadFile(file, sign);
      if (invalid) {
        setStatus("error");
        setError(invalid);
        return;
      }

      const result = await uploadToCloudinary({
        file,
        sign,
        onProgress: setProgress,
        onStart: (handle) => (handleRef.current = handle),
      });
      setStatus("done");
      setProgress(100);
      onUploaded(result, file);
    } catch (err) {
      if ((err as DOMException).name === "AbortError") {
        setStatus("idle");
        return;
      }
      setStatus("error");
      setError(err instanceof Error ? err.message : "Upload failed.");
    }
  }

  function onPick(files: FileList | null) {
    const file = files?.[0];
    if (file) void start(file);
  }

  const busy = status === "uploading";

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-disabled={busy}
        onClick={() => !busy && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (!busy && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (!busy) onPick(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[var(--radius-card)] border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
          dragOver ? "border-primary bg-primary/5" : "border-border bg-surface hover:border-primary/40"
        }`}
      >
        {busy ? (
          <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
        ) : (
          <CloudUpload className="size-5 text-muted" aria-hidden />
        )}
        <span className="text-sm text-foreground">
          {busy ? `Uploading… ${progress}%` : `Drop a file here or click to choose (${label})`}
        </span>
      </div>

      {/* Progress bar */}
      {busy && (
        <div
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border"
          role="progressbar"
          aria-label="Upload progress"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
        </div>
      )}

      <p aria-live="polite" className="mt-1 min-h-5 text-xs text-muted">
        {status === "error" && error ? (
          <span className="text-danger">
            {error}{" "}
            <button type="button" className="font-medium text-primary hover:underline" onClick={() => inputRef.current?.click()}>
              Retry
            </button>
            <button
              type="button"
              aria-label="Dismiss upload error"
              className="ml-2 text-muted hover:text-foreground"
              onClick={() => {
                setStatus("idle");
                setError(null);
              }}
            >
              <X className="inline size-3.5" aria-hidden />
            </button>
          </span>
        ) : status === "done" ? (
          <span className="inline-flex items-center gap-1 text-accent">
            <FileText className="size-3.5" aria-hidden /> Upload complete
          </span>
        ) : (
          ""
        )}
      </p>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT[purpose]}
        aria-label={label}
        className="sr-only"
        onChange={(e) => {
          onPick(e.target.files);
          e.target.value = "";
        }}
      />
      {busy && (
        <Button type="button" variant="secondary" size="sm" onClick={() => handleRef.current?.cancel()}>
          Cancel upload
        </Button>
      )}
    </div>
  );
}
