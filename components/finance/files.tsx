"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, FileText, Paperclip, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { attachFinanceFile, createFinanceUploadUrl, getFinanceFileUrl, removeFinanceFile, type ExpenseFile } from "@/app/actions/finance";
import { Select, Spinner } from "@/components/admin/ui";
import { FILE_KINDS, FILE_KIND_LABELS, FINANCE_FILE_MAX_BYTES, FINANCE_FILE_TYPES, expenseRef, formatDateTime, type FileKind } from "@/lib/finance";

/** SHA-256 of a file, hex, for spotting the same bill submitted twice. */
async function sha256(file: File): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export type UploadTarget = { target: "expense" | "fund_receipt" | "advance"; targetId: string };

/**
 * Uploads one file to the private finance-files bucket and records it
 * against the target. Returns the reference numbers of other expenses
 * that already carry the same file, or null if it failed.
 */
export async function uploadFinanceFile(file: File, kind: FileKind, to: UploadTarget): Promise<number[] | null> {
  if (!FINANCE_FILE_TYPES.includes(file.type)) {
    toast.error(`${file.name}: upload a PDF or a photo (JPG, PNG, WEBP, HEIC).`);
    return null;
  }
  if (file.size > FINANCE_FILE_MAX_BYTES) {
    toast.error(`${file.name} is larger than 15 MB.`);
    return null;
  }
  const link = await createFinanceUploadUrl(file.name, file.type, file.size).catch(() => null);
  if (!link || !link.success) {
    toast.error(link && !link.success ? link.error : "Upload failed. Try again.");
    return null;
  }
  const { error } = await createClient().storage.from("finance-files").uploadToSignedUrl(link.path, link.token, file, { contentType: file.type });
  if (error) {
    toast.error("Upload failed. Try again.");
    return null;
  }
  const res = await attachFinanceFile({
    ...to,
    kind,
    path: link.path,
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
    sha256: await sha256(file),
  }).catch(() => null);
  if (!res || !res.success) {
    toast.error(res && !res.success ? res.error : "Upload failed. Try again.");
    return null;
  }
  if (res.duplicates.length) {
    toast.warning(`This file is already attached to ${res.duplicates.map(expenseRef).join(", ")}. Check it isn't claimed twice.`, { duration: 10000 });
  }
  return res.duplicates;
}

/** Pick a kind, then upload from files or straight from the phone camera. */
export function FileUploader({
  to,
  defaultKind = "bill",
  kinds = FILE_KINDS,
  onUploaded,
  compact = false,
}: {
  to: UploadTarget;
  defaultKind?: FileKind;
  kinds?: readonly FileKind[];
  onUploaded: () => void;
  compact?: boolean;
}) {
  const [kind, setKind] = useState<FileKind>(defaultKind);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  async function handle(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    let ok = 0;
    for (const f of Array.from(files)) {
      if ((await uploadFinanceFile(f, kind, to)) !== null) ok++;
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (cameraRef.current) cameraRef.current.value = "";
    if (ok) {
      toast.success(ok === 1 ? "File added." : `${ok} files added.`);
      onUploaded();
    }
  }

  return (
    <div className={compact ? "flex flex-wrap items-center gap-2" : "flex flex-col gap-2.5 sm:flex-row sm:items-center"}>
      {kinds.length > 1 && (
        <Select
          aria-label="What is this file?"
          value={kind}
          onChange={(e) => setKind(e.target.value as FileKind)}
          className="py-2.5 text-[14px] sm:w-[220px]"
          disabled={busy}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {FILE_KIND_LABELS[k]}
            </option>
          ))}
        </Select>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => cameraRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-full bg-ignite-primary px-4 py-2.5 font-ui text-[14px] font-bold text-ignite-on-primary hover:bg-ignite-primary-hover disabled:opacity-60 sm:hidden"
        >
          <Camera className="h-4 w-4" /> Take photo
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-full border border-ignite-edge/[0.16] px-4 py-2.5 font-ui text-[14px] font-semibold text-ignite-ink hover:bg-ignite-lavender disabled:opacity-60"
        >
          {busy ? <Spinner /> : <Paperclip className="h-4 w-4" />}
          {busy ? "Uploading…" : "Upload file"}
        </button>
      </div>
      <input ref={fileRef} type="file" multiple accept={FINANCE_FILE_TYPES.join(",")} className="hidden" onChange={(e) => handle(e.target.files)} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => handle(e.target.files)} />
    </div>
  );
}

export function FileList({
  files,
  canRemove,
  onChanged,
  duplicates = [],
}: {
  files: ExpenseFile[];
  canRemove: (f: ExpenseFile) => boolean;
  onChanged: () => void;
  duplicates?: { file_id: string; refs: number[] }[];
}) {
  const [busy, setBusy] = useState<string | null>(null);

  async function open(f: ExpenseFile) {
    setBusy(f.id);
    const res = await getFinanceFileUrl(f.id);
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    window.open(res.url, "_blank", "noopener,noreferrer");
  }
  async function remove(f: ExpenseFile) {
    setBusy(f.id);
    const res = await removeFinanceFile(f.id);
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    toast.success("File removed.");
    onChanged();
  }

  if (!files.length) return <p className="m-0 font-ui text-[14px] text-ignite-muted">No files yet.</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {files.map((f) => {
        const dup = duplicates.find((d) => d.file_id === f.id);
        return (
          <li key={f.id} className="flex flex-col gap-1 rounded-xl border border-ignite-edge/[0.08] px-3 py-2.5">
            <div className="flex items-center gap-3">
              <FileText className="h-5 w-5 flex-none text-ignite-muted" />
              <button
                type="button"
                onClick={() => open(f)}
                disabled={busy === f.id}
                className="min-w-0 flex-1 truncate text-left font-ui text-[14px] font-semibold text-ignite-ink underline-offset-2 hover:underline"
              >
                {f.file_name}
              </button>
              <span className="flex-none rounded-full bg-ignite-lavender px-2.5 py-0.5 font-ui text-[11px] font-bold text-ignite-ink">
                {FILE_KIND_LABELS[f.kind] ?? f.kind}
              </span>
              {busy === f.id ? (
                <Spinner />
              ) : (
                canRemove(f) && (
                  <button type="button" onClick={() => remove(f)} aria-label={`Remove ${f.file_name}`} className="text-ignite-muted hover:text-ignite-danger">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )
              )}
            </div>
            <span className="pl-8 font-ui text-[12px] text-ignite-muted">
              {f.uploaded_by_name ? `${f.uploaded_by_name} · ` : ""}
              {formatDateTime(f.created_at)}
              {f.size_bytes ? ` · ${Math.max(1, Math.round(f.size_bytes / 1024))} KB` : ""}
            </span>
            {dup && (
              <span className="pl-8 font-ui text-[12px] font-semibold text-ignite-danger">
                Same file is on {dup.refs.map(expenseRef).join(", ")}: check it isn&apos;t claimed twice.
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
