"use client";

import type { LineOption, VendorOption } from "@/app/actions/finance";
import { Select } from "@/components/admin/ui";

/** Budget subcategory picker, grouped by category (names only). */
export function LineSelect({
  lines,
  value,
  onChange,
  id,
  disabled,
}: {
  lines: LineOption[];
  value: string;
  onChange: (id: string) => void;
  id?: string;
  disabled?: boolean;
}) {
  const cats = [...new Map(lines.map((l) => [l.category_id, l.category])).entries()];
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} required>
      <option value="">Choose the budget subcategory…</option>
      {cats.map(([cid, name]) => (
        <optgroup key={cid} label={name}>
          {lines
            .filter((l) => l.category_id === cid)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.section && l.section !== name ? `${l.section} · ` : ""}
                {l.description}
              </option>
            ))}
        </optgroup>
      ))}
    </Select>
  );
}

export function VendorSelect({
  vendors,
  value,
  onChange,
  id,
  disabled,
}: {
  vendors: VendorOption[];
  value: string;
  onChange: (id: string) => void;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} required>
      <option value="">Choose a verified vendor…</option>
      {vendors.map((v) => (
        <option key={v.id} value={v.id}>
          {v.legal_name}
          {v.gstin ? ` · ${v.gstin}` : " · no GST"}
          {` · ${v.bank_name} ••${v.account_last4}`}
        </option>
      ))}
    </Select>
  );
}

export function CommitteeSelect({
  committees,
  value,
  onChange,
  id,
}: {
  committees: { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
  id?: string;
}) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">No particular committee</option>
      {committees.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}
