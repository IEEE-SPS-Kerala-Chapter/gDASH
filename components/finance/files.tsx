"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, FileText, Paperclip, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { attachFinanceFile, createFinanceUploadUrl, getFinanceFileUrl, removeFinanceFile, type FinFile } from "@/app/actions/finance";
import { Select, Spinner } from "@/components/admin/ui";
import { FILE_KINDS, FILE_KIND_LABELS, FINANCE_FILE_MAX_BYTES, FINANCE_FILE_TYPES, formatDateTime, type FileKind, type FileTarget } from "@/lib/finance";

/** SHA-256 of a file, hex, for spotting the same bill submitted twice. */
async function sha256(file: File): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export type UploadTarget = { target: FileTarget; targetId: string };

/**
 * Uploads one file to the private finance-files bucket and records it
 * against the target. Returns the references of other bills that already
 * carry the same file, or null if it failed.
 */
export async function uploadFinanceFile(file: File, kind: FileKind, to: UploadTarget): Promise<string[] | null> {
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
    toast.warning(`This file is already attached to ${res.duplicates.join(", ")}. Check it isn't claimed twice.`, { duration: 10000 });
  }
  return res.duplicates;
}

/** Pick a kind, then upload from files or straight from the phone camera. */
export function FileUploader({
  to,
  defaultKind = "supporting",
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
  showRemoved = true,
}: {
  files: FinFile[];
  canRemove: (f: FinFile) => boolean;
  onChanged: () => void;
  /** Removed files stay on record; show them struck through. */
  showRemoved?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  async function open(f: FinFile) {
    setBusy(f.id);
    const res = await getFinanceFileUrl(f.id);
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    window.open(res.url, "_blank", "noopener,noreferrer");
  }
  async function remove(f: FinFile) {
    setBusy(f.id);
    const res = await removeFinanceFile(f.id);
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    toast.success("File removed.");
    onChanged();
  }

  const shown = showRemoved ? files : files.filter((f) => !f.removed_at);
  if (!shown.length) return <p className="m-0 font-ui text-[14px] text-ignite-muted">No files yet.</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {shown.map((f) => {
        return (
          <li key={f.id} className={`flex flex-col gap-1 rounded-xl border border-ignite-edge/[0.08] px-3 py-2.5 ${f.removed_at ? "opacity-60" : ""}`}>
            <div className="flex items-center gap-3">
              <FileText className="h-5 w-5 flex-none text-ignite-muted" />
              <button
                type="button"
                onClick={() => open(f)}
                disabled={busy === f.id}
                className={`min-w-0 flex-1 truncate text-left font-ui text-[14px] font-semibold text-ignite-ink underline-offset-2 hover:underline ${f.removed_at ? "line-through" : ""}`}
              >
                {f.file_name}
              </button>
              <span className="flex-none rounded-full bg-ignite-lavender px-2.5 py-0.5 font-ui text-[11px] font-bold text-ignite-ink">
                {FILE_KIND_LABELS[f.kind] ?? f.kind}
              </span>
              {busy === f.id ? (
                <Spinner />
              ) : (
                !f.removed_at && canRemove(f) && (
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
            {f.removed_at && <span className="pl-8 font-ui text-[12px] text-ignite-muted">Removed {formatDateTime(f.removed_at)} (kept on record)</span>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Pick files in a form before the record exists; the form uploads them
 * after saving. Same look as FileUploader, with the chosen files listed.
 */
export function FilePicker({
  files,
  onChange,
  multiple = true,
  label = "Attach file",
}: {
  files: File[];
  onChange: (files: File[]) => void;
  multiple?: boolean;
  label?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  function add(list: FileList | null) {
    if (!list?.length) return;
    const picked = Array.from(list).filter((f) => {
      if (!FINANCE_FILE_TYPES.includes(f.type)) {
        toast.error(`${f.name}: upload a PDF or a photo (JPG, PNG, WEBP, HEIC).`);
        return false;
      }
      if (f.size > FINANCE_FILE_MAX_BYTES) {
        toast.error(`${f.name} is larger than 15 MB.`);
        return false;
      }
      return true;
    });
    onChange(multiple ? [...files, ...picked] : picked.slice(0, 1));
    if (fileRef.current) fileRef.current.value = "";
    if (cameraRef.current) cameraRef.current.value = "";
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => cameraRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-full bg-ignite-primary px-4 py-2.5 font-ui text-[14px] font-bold text-ignite-on-primary hover:bg-ignite-primary-hover sm:hidden"
        >
          <Camera className="h-4 w-4" /> Take photo
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-full border border-ignite-edge/[0.16] px-4 py-2.5 font-ui text-[14px] font-semibold text-ignite-ink hover:bg-ignite-lavender"
        >
          <Paperclip className="h-4 w-4" /> {files.length && !multiple ? "Replace file" : label}
        </button>
      </div>
      {files.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-xl border border-ignite-edge/[0.08] px-3 py-2 font-ui text-[13px] text-ignite-ink">
              <FileText className="h-4 w-4 flex-none text-ignite-muted" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="flex-none text-ignite-muted">{Math.max(1, Math.round(f.size / 1024))} KB</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))} className="text-ignite-muted hover:text-ignite-danger">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input ref={fileRef} type="file" multiple={multiple} accept={FINANCE_FILE_TYPES.join(",")} className="hidden" onChange={(e) => add(e.target.files)} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => add(e.target.files)} />
    </div>
  );
}
