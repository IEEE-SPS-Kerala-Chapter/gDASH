"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { deleteVendor, saveVendor, type VendorRow } from "@/app/actions/finance";
import { Field, Panel, TextArea, TextInput } from "@/components/admin/ui";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { EmptyState, Modal, SmallButton } from "@/components/finance/ui";
import { formatINR } from "@/lib/finance";

/** Finance → Vendors: contact, GSTIN and payment details in one place. */
export function VendorsView({ vendors }: { vendors: VendorRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Partial<VendorRow> | null>(null);
  const [removing, setRemoving] = useState<VendorRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? vendors.filter((v) => [v.name, v.contact_name, v.gstin, v.phone].filter(Boolean).join(" ").toLowerCase().includes(n)) : vendors;
  }, [vendors, q]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ignite-muted" />
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vendors" className="py-2.5 pl-10 text-[15px]" />
        </div>
        <SmallButton tone="primary" onClick={() => setEditing({})}>
          <Plus className="h-4 w-4" /> Add vendor
        </SmallButton>
      </div>
      {rows.length === 0 ? (
        <EmptyState>{vendors.length ? "No vendor matches." : "No vendors yet. Add caterers, decorators, printers… so bills can be linked to them."}</EmptyState>
      ) : (
        rows.map((v) => (
          <Panel key={v.id} className="flex flex-col gap-1.5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-ui text-[16px] font-bold text-ignite-ink">{v.name}</span>
                <span className="font-ui text-[13px] text-ignite-muted">
                  {[v.contact_name, v.phone, v.email].filter(Boolean).join(" · ") || "No contact details"}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-ui text-[13px] tabular-nums text-ignite-muted">
                  {v.bill_count} bill{v.bill_count === 1 ? "" : "s"} · {formatINR(v.billed_paise)} billed · {formatINR(v.paid_paise)} paid
                </span>
                <button type="button" onClick={() => setEditing(v)} aria-label={`Edit ${v.name}`} className="text-ignite-muted hover:text-ignite-ink">
                  <Pencil className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => setRemoving(v)} aria-label={`Remove ${v.name}`} className="text-ignite-muted hover:text-ignite-danger">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 font-ui text-[13px] text-ignite-ink-soft">
              {v.gstin && <span>GSTIN {v.gstin}</span>}
              {v.upi_id && <span>UPI {v.upi_id}</span>}
              {v.bank_details && <span>{v.bank_details}</span>}
            </div>
            {v.notes && <span className="font-ui text-[13px] text-ignite-muted">{v.notes}</span>}
          </Panel>
        ))
      )}

      {editing && <VendorDialog vendor={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); router.refresh(); }} />}
      {removing && (
        <ConfirmDialog
          title="Remove this vendor?"
          confirmLabel="Remove"
          busy={busy}
          onConfirm={async () => {
            setBusy(true);
            const res = await deleteVendor(removing.id);
            setBusy(false);
            if (!res.success) return toast.error(res.error);
            setRemoving(null);
            router.refresh();
          }}
          onCancel={() => setRemoving(null)}
        >
          <p className="m-0">{removing.name}. Bills linked to it keep the vendor&apos;s name.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function VendorDialog({ vendor, onClose, onDone }: { vendor: Partial<VendorRow>; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({
    name: vendor.name ?? "",
    contact_name: vendor.contact_name ?? "",
    phone: vendor.phone ?? "",
    email: vendor.email ?? "",
    gstin: vendor.gstin ?? "",
    upi_id: vendor.upi_id ?? "",
    bank_details: vendor.bank_details ?? "",
    notes: vendor.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });

  async function go() {
    setBusy(true);
    const res = await saveVendor({ id: vendor.id ?? null, ...v });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Vendor saved.");
    onDone();
  }

  return (
    <Modal title={vendor.id ? "Edit vendor" : "Add vendor"} onClose={onClose} busy={busy} wide>
      <Field label="Name">
        <TextInput value={v.name} maxLength={120} onChange={set("name")} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Contact person">
          <TextInput value={v.contact_name} maxLength={80} onChange={set("contact_name")} />
        </Field>
        <Field label="Phone">
          <TextInput value={v.phone} inputMode="tel" onChange={set("phone")} />
        </Field>
        <Field label="Email">
          <TextInput value={v.email} type="email" onChange={set("email")} />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="GSTIN">
          <TextInput value={v.gstin} maxLength={15} onChange={set("gstin")} placeholder="32ABCDE1234F1Z5" />
        </Field>
        <Field label="UPI ID">
          <TextInput value={v.upi_id} maxLength={80} onChange={set("upi_id")} />
        </Field>
      </div>
      <Field label="Bank details">
        <TextInput value={v.bank_details} maxLength={300} onChange={set("bank_details")} placeholder="A/c no, IFSC, branch" />
      </Field>
      <Field label="Notes">
        <TextArea rows={2} value={v.notes} maxLength={500} onChange={set("notes")} placeholder="e.g. 50% advance, balance after the event" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={go}>
          Save
        </SmallButton>
      </div>
    </Modal>
  );
}
