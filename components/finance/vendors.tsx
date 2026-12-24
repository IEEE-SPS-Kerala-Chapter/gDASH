"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Eye, Plus } from "lucide-react";
import {
  revealVendorBank,
  saveVendor,
  saveVendorBank,
  setVendorStatus,
  type BankVersion,
  type BillRow,
  type VendorInput,
  type VendorRow,
} from "@/app/actions/finance-bills";
import type { FinFile, HistoryRow } from "@/app/actions/finance";
import type { FinAccess } from "@/lib/finance";
import { Field, Select, TextArea, TextInput } from "@/components/admin/ui";
import { HistoryList, NoteModal } from "@/components/finance/common";
import { FileList, FileUploader } from "@/components/finance/files";
import { EmptyState, Facts, Modal, Money, Notice, RowLink, Section, SmallButton, StatusBadge, Table, Td, When } from "@/components/finance/ui";
import { GST_REG_TYPES, INDIAN_STATES, MSME_STATUS, VENDOR_STATUS, VENDOR_TYPES, billRef, todayIst, vendorRef } from "@/lib/finance";

export function VendorList({ vendors, access }: { vendors: VendorRow[]; access: FinAccess }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return vendors.filter(
      (v) => (!status || v.status === status) && (!s || `${vendorRef(v.ref_no)} ${v.legal_name} ${v.gstin ?? ""} ${v.pan ?? ""} ${v.state ?? ""}`.toLowerCase().includes(s)),
    );
  }, [vendors, q, status]);
  return (
    <div className="flex flex-col gap-3">
      {access.owner_ok && (
        <div>
          <SmallButton tone="primary" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add vendor
          </SmallButton>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <TextInput placeholder="Search by name, GSTIN, PAN or state" value={q} onChange={(e) => setQ(e.target.value)} className="py-2.5 text-[14px]" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="py-2.5 text-[14px] sm:w-[220px]" aria-label="Status">
          <option value="">Any status</option>
          {Object.entries(VENDOR_STATUS).map(([k, m]) => (
            <option key={k} value={k}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
      <Table head={["Ref", "Vendor", "State", "GSTIN / PAN", "Bank", "Bills", "Status"]} empty={!rows.length && <EmptyState>{vendors.length ? "Nothing matches." : "No vendors yet."}</EmptyState>}>
        {rows.map((v) => (
          <tr key={v.id}>
            <Td>
              <RowLink href={`/dashboard/finance/vendors/${v.id}`}>{vendorRef(v.ref_no)}</RowLink>
            </Td>
            <Td>
              {v.legal_name}
              <div className="text-[12px] text-ignite-muted">{VENDOR_TYPES[v.vendor_type] ?? v.vendor_type}</div>
            </Td>
            <Td>{v.state ?? "—"}</Td>
            <Td>
              {v.gstin ?? "Not registered"}
              <div className="text-[12px] text-ignite-muted">{v.pan ?? "No PAN"}</div>
            </Td>
            <Td>{v.bank ? `${v.bank.bank_name} ••${v.bank.account_last4}` : access.owner_ok ? "—" : "Hidden"}</Td>
            <Td right>{v.bill_count}</Td>
            <Td>
              <StatusBadge set="vendor" status={v.status} />
            </Td>
          </tr>
        ))}
      </Table>
      {adding && (
        <VendorFormModal
          vendor={null}
          onClose={() => setAdding(false)}
          onSaved={(id) => {
            setAdding(false);
            router.push(`/dashboard/finance/vendors/${id}`);
          }}
        />
      )}
    </div>
  );
}

export function VendorFormModal({ vendor, onClose, onSaved }: { vendor: VendorRow | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [v, setV] = useState<VendorInput>({
    legalName: vendor?.legal_name ?? "",
    vendorType: vendor?.vendor_type ?? "company",
    contactPerson: vendor?.contact_person ?? "",
    phone: vendor?.phone ?? "",
    email: vendor?.email ?? "",
    address: vendor?.address ?? "",
    state: vendor?.state ?? "Kerala",
    pinCode: vendor?.pin_code ?? "",
    pan: vendor?.pan ?? "",
    gstStatus: (vendor?.gst_status as "registered" | "unregistered") ?? "registered",
    gstin: vendor?.gstin ?? "",
    gstRegType: vendor?.gst_reg_type ?? "regular",
    msmeStatus: (vendor?.msme_status as "not_msme") ?? "not_msme",
    msmeNumber: vendor?.msme_number ?? "",
    notes: vendor?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof VendorInput>(k: K, val: VendorInput[K]) => setV((p) => ({ ...p, [k]: val }));

  async function save() {
    setBusy(true);
    const res = await saveVendor(vendor?.id ?? null, v);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    if (res.duplicates.length) toast.warning(`Same ${res.duplicates.map((d) => `${d.field} as ${d.legal_name}`).join(", ")}. Check it isn't a duplicate vendor.`, { duration: 10000 });
    else toast.success(vendor ? "Vendor saved." : "Vendor added. Add the bank details next.");
    onSaved(res.id);
  }

  return (
    <Modal title={vendor ? `Edit ${vendor.legal_name}` : "Add a vendor"} onClose={onClose} busy={busy} wide>
      {vendor?.status === "active" && <Notice tone="warn">Changing the PAN, GSTIN or state sends the vendor back for verification.</Notice>}
      <Field label="Legal name">
        <TextInput value={v.legalName} onChange={(e) => set("legalName", e.target.value)} maxLength={160} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Type">
          <Select value={v.vendorType} onChange={(e) => set("vendorType", e.target.value)}>
            {Object.entries(VENDOR_TYPES).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Contact person">
          <TextInput value={v.contactPerson} onChange={(e) => set("contactPerson", e.target.value)} maxLength={100} />
        </Field>
        <Field label="Phone">
          <TextInput type="tel" value={v.phone} onChange={(e) => set("phone", e.target.value)} maxLength={25} />
        </Field>
        <Field label="Email">
          <TextInput type="email" value={v.email} onChange={(e) => set("email", e.target.value)} />
        </Field>
      </div>
      <Field label="Address">
        <TextArea value={v.address} onChange={(e) => set("address", e.target.value)} rows={2} maxLength={400} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="State" hint="Decides CGST + SGST or IGST.">
          <Select value={v.state} onChange={(e) => set("state", e.target.value)}>
            <option value="">—</option>
            {INDIAN_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="PIN code">
          <TextInput inputMode="numeric" value={v.pinCode} onChange={(e) => set("pinCode", e.target.value)} maxLength={6} />
        </Field>
        <Field label="PAN">
          <TextInput value={v.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} maxLength={10} />
        </Field>
        <Field label="GST registration">
          <Select value={v.gstStatus} onChange={(e) => set("gstStatus", e.target.value as "registered" | "unregistered")}>
            <option value="registered">Registered</option>
            <option value="unregistered">Not registered</option>
          </Select>
        </Field>
        {v.gstStatus === "registered" && (
          <>
            <Field label="GSTIN">
              <TextInput value={v.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} maxLength={15} />
            </Field>
            <Field label="GST registration type">
              <Select value={v.gstRegType} onChange={(e) => set("gstRegType", e.target.value)}>
                {Object.entries(GST_REG_TYPES).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <Field label="MSME">
          <Select value={v.msmeStatus} onChange={(e) => set("msmeStatus", e.target.value as VendorInput["msmeStatus"])}>
            {Object.entries(MSME_STATUS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {v.msmeStatus !== "not_msme" && (
          <Field label="Udyam number">
            <TextInput value={v.msmeNumber} onChange={(e) => set("msmeNumber", e.target.value)} maxLength={40} />
          </Field>
        )}
      </div>
      <Field label="Notes (optional)">
        <TextArea value={v.notes} onChange={(e) => set("notes", e.target.value)} rows={2} maxLength={500} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={save}>
          Save
        </SmallButton>
      </div>
    </Modal>
  );
}

function BankModal({ vendorId, hasBank, onClose, onSaved }: { vendorId: string; hasBank: boolean; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ accountHolder: "", bankName: "", accountNumber: "", ifsc: "", accountType: "current" as "savings" | "current" | "other", upiId: "", effectiveDate: todayIst(), changeReason: "" });
  const [confirmNo, setConfirmNo] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (v.accountNumber !== confirmNo) return toast.error("The account numbers don't match.");
    setBusy(true);
    const res = await saveVendorBank(vendorId, v);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(
      res.invalidated
        ? `Bank details saved. ${res.invalidated} payment email(s) using the old details were invalidated. Verify the vendor again before paying.`
        : "Bank details saved. Verify them (e.g. against a cancelled cheque) and activate the vendor.",
      { duration: 10000 },
    );
    onSaved();
  }
  return (
    <Modal title={hasBank ? "Change bank details" : "Add bank details"} onClose={onClose} busy={busy}>
      {hasBank && <Notice tone="warn">A change creates a new version, sends the vendor back for verification and invalidates payment emails not yet settled.</Notice>}
      <Field label="Account holder">
        <TextInput value={v.accountHolder} onChange={(e) => setV({ ...v, accountHolder: e.target.value })} maxLength={120} />
      </Field>
      <Field label="Bank">
        <TextInput value={v.bankName} onChange={(e) => setV({ ...v, bankName: e.target.value })} maxLength={100} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Account number">
          <TextInput inputMode="numeric" autoComplete="off" value={v.accountNumber} onChange={(e) => setV({ ...v, accountNumber: e.target.value.replace(/\s/g, "") })} />
        </Field>
        <Field label="Confirm account number">
          <TextInput inputMode="numeric" autoComplete="off" value={confirmNo} onChange={(e) => setConfirmNo(e.target.value.replace(/\s/g, ""))} onPaste={(e) => e.preventDefault()} />
        </Field>
        <Field label="IFSC">
          <TextInput value={v.ifsc} onChange={(e) => setV({ ...v, ifsc: e.target.value.toUpperCase().trim() })} maxLength={11} />
        </Field>
        <Field label="Account type">
          <Select value={v.accountType} onChange={(e) => setV({ ...v, accountType: e.target.value as "savings" | "current" | "other" })}>
            <option value="current">Current</option>
            <option value="savings">Savings</option>
            <option value="other">Other</option>
          </Select>
        </Field>
        <Field label="UPI ID (optional)">
          <TextInput value={v.upiId} onChange={(e) => setV({ ...v, upiId: e.target.value.trim() })} maxLength={130} />
        </Field>
        <Field label="Effective from">
          <TextInput type="date" value={v.effectiveDate} onChange={(e) => setV({ ...v, effectiveDate: e.target.value })} />
        </Field>
      </div>
      <Field label={hasBank ? "Reason for the change" : "Note (optional)"}>
        <TextInput value={v.changeReason} onChange={(e) => setV({ ...v, changeReason: e.target.value })} maxLength={500} />
      </Field>
      <p className="m-0 font-ui text-[12px] text-ignite-muted">Attach the cancelled cheque or bank letter under Documents (kind “Bank proof”).</p>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={save}>
          Save bank details
        </SmallButton>
      </div>
    </Modal>
  );
}

export function VendorDetailView({
  data,
}: {
  data: {
    access: FinAccess;
    vendor: VendorRow;
    bankVersions: BankVersion[];
    files: FinFile[];
    history: HistoryRow[];
    duplicates: { id: string; ref_no: number; legal_name: string; field: string }[];
    bills: BillRow[];
  };
}) {
  const router = useRouter();
  const { vendor: v, access } = data;
  const owner = access.owner_ok;
  const [dialog, setDialog] = useState<null | "edit" | "bank" | "activate" | "deactivate" | "pending">(null);
  const [revealed, setRevealed] = useState<Record<string, { accountNumber: string; ifsc: string }>>({});
  const refresh = () => router.refresh();

  async function reveal(id: string) {
    const res = await revealVendorBank(id);
    if (!res.success) return toast.error(res.error);
    setRevealed((r) => ({ ...r, [id]: res }));
  }

  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/finance/vendors" className="font-ui text-[13px] text-ignite-muted hover:text-ignite-ink">
        ← Vendors
      </Link>
      <Section
        title={`${vendorRef(v.ref_no)} · ${v.legal_name}`}
        actions={
          owner && (
            <>
              <SmallButton onClick={() => setDialog("edit")}>Edit</SmallButton>
              <SmallButton onClick={() => setDialog("bank")}>{v.bank ? "Change bank details" : "Add bank details"}</SmallButton>
              {v.status !== "active" && (
                <SmallButton tone="success" onClick={() => setDialog("activate")}>
                  Verify and activate
                </SmallButton>
              )}
              {v.status === "draft" && <SmallButton onClick={() => setDialog("pending")}>Send for verification</SmallButton>}
              {v.status !== "inactive" && (
                <SmallButton tone="danger" onClick={() => setDialog("deactivate")}>
                  Deactivate
                </SmallButton>
              )}
            </>
          )
        }
      >
        <StatusBadge set="vendor" status={v.status} />
        {data.duplicates.length > 0 && (
          <Notice tone="danger">
            Possible duplicate:{" "}
            {data.duplicates.map((d, i) => (
              <span key={d.id + d.field}>
                {i ? ", " : ""}same {d.field} as <RowLink href={`/dashboard/finance/vendors/${d.id}`}>{d.legal_name}</RowLink>
              </span>
            ))}
            .
          </Notice>
        )}
        <Facts
          items={[
            ["Type", VENDOR_TYPES[v.vendor_type] ?? v.vendor_type],
            ["Contact", [v.contact_person, v.phone, v.email].filter(Boolean).join(" · ")],
            ["Address", [v.address, v.state, v.pin_code].filter(Boolean).join(", ")],
            ["PAN", v.pan],
            ["GST", v.gst_status === "registered" ? `${v.gstin ?? "—"} (${GST_REG_TYPES[v.gst_reg_type ?? ""] ?? "registered"})` : "Not registered"],
            ["MSME", v.msme_status !== "not_msme" ? `${MSME_STATUS[v.msme_status]}${v.msme_number ? ` · ${v.msme_number}` : ""}` : null],
            ["Verified", v.verified_at ? <>{v.verified_by_name ?? "—"}, <When value={v.verified_at} time /></> : null],
            ["Notes", v.notes],
          ]}
        />
      </Section>

      {owner && (
        <Section title="Bank details">
          {data.bankVersions.length === 0 ? (
            <p className="m-0 font-ui text-[14px] text-ignite-muted">No bank details yet.</p>
          ) : (
            <Table head={["Version", "Account holder", "Bank", "Account", "IFSC", "Effective", "Changed by", ""]}>
              {data.bankVersions.map((b) => {
                const r = revealed[b.id];
                const current = v.bank_version_id === b.id;
                return (
                  <tr key={b.id} className={current ? "" : "opacity-60"}>
                    <Td>
                      v{b.version_no} {current && <span className="text-[11px] font-bold text-ignite-success">current</span>}
                    </Td>
                    <Td>{b.account_holder}</Td>
                    <Td>{b.bank_name}</Td>
                    <Td className="font-mono">{r ? r.accountNumber : `••••${b.account_last4}`}</Td>
                    <Td className="font-mono">{r ? r.ifsc : "•••••••••••"}</Td>
                    <Td>
                      <When value={b.effective_date} />
                    </Td>
                    <Td>
                      {b.changed_by_name ?? "—"}
                      {b.change_reason && <div className="text-[12px] text-ignite-muted">{b.change_reason}</div>}
                    </Td>
                    <Td>
                      {!r && (
                        <button type="button" onClick={() => reveal(b.id)} className="inline-flex items-center gap-1 font-ui text-[12px] font-semibold text-ignite-magenta" title="Viewing is logged">
                          <Eye className="h-3.5 w-3.5" /> Show
                        </button>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
          <p className="m-0 font-ui text-[12px] text-ignite-muted">Showing a full account number is recorded in the vendor&apos;s history.</p>
        </Section>
      )}

      {owner && (
        <Section title="Documents">
          <FileList files={data.files} canRemove={() => true} onChanged={refresh} />
          <FileUploader to={{ target: "vendor", targetId: v.id }} kinds={["bank_proof", "vendor_document", "other"]} defaultKind="bank_proof" onUploaded={refresh} compact />
        </Section>
      )}

      <Section title="Bills">
        {data.bills.length === 0 ? (
          <p className="m-0 font-ui text-[14px] text-ignite-muted">No bills yet.</p>
        ) : (
          <Table head={["Bill", "Invoice", "Gross", "Net", "Paid", "Approval", "Payment"]}>
            {data.bills.map((b) => (
              <tr key={b.id}>
                <Td>
                  <RowLink href={`/dashboard/finance/bills/${b.id}`}>{billRef(b.ref_no)}</RowLink>
                </Td>
                <Td>
                  {b.invoice_no} · <When value={b.invoice_date} />
                </Td>
                <Td right>
                  <Money paise={b.gross_paise} />
                </Td>
                <Td right>
                  <Money paise={b.net_paise} />
                </Td>
                <Td right>
                  <Money paise={b.paid_paise} />
                </Td>
                <Td>
                  <StatusBadge set="approval" status={b.approval_status} />
                </Td>
                <Td>{b.approval_status === "approved" && <StatusBadge set="payment" status={b.payment_status} />}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title="History">
        <HistoryList rows={data.history} />
      </Section>

      {dialog === "edit" && (
        <VendorFormModal
          vendor={v}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      )}
      {dialog === "bank" && (
        <BankModal
          vendorId={v.id}
          hasBank={Boolean(v.bank_version_id)}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      )}
      {(dialog === "activate" || dialog === "deactivate" || dialog === "pending") && (
        <NoteModal
          title={dialog === "activate" ? "Verify and activate this vendor" : dialog === "deactivate" ? "Deactivate this vendor" : "Send for verification"}
          label={dialog === "activate" ? "How you verified it" : "Reason"}
          hint={dialog === "activate" ? "e.g. 'Cancelled cheque checked; GSTIN checked on the GST portal'." : undefined}
          required={dialog === "deactivate"}
          confirmLabel={dialog === "activate" ? "Activate" : dialog === "deactivate" ? "Deactivate" : "Send"}
          tone={dialog === "deactivate" ? "danger" : dialog === "activate" ? "success" : "primary"}
          onClose={() => setDialog(null)}
          onSubmit={async (note) => {
            const res = await setVendorStatus(v.id, dialog === "activate" ? "active" : dialog === "deactivate" ? "inactive" : "pending_verification", note);
            if (!res.success) {
              toast.error(res.error);
              return false;
            }
            toast.success("Vendor updated.");
            refresh();
            return true;
          }}
        />
      )}
    </div>
  );
}
