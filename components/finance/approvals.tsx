import type { DashboardData } from "@/app/actions/finance-reports";
import { EmptyState, Money, Notice, RowLink, Section, StatusBadge, Table, Td, When } from "@/components/finance/ui";
import { advanceRef, billRef, entryRef, formatINR, instructionRef, statusLabel } from "@/lib/finance";

/** Finance → Approvals: the Budget Owner's queue. */
export function ApprovalsView({ owner }: { owner: NonNullable<DashboardData["owner"]> }) {
  const empty =
    !owner.advancesToApprove.length && !owner.billsToApprove.length && !owner.entriesToVerify.length && !owner.awaitingDispatch.length && !owner.paymentsInProgress.length;
  return (
    <div className="flex flex-col gap-4">
      {empty && <EmptyState>Nothing waiting for you.</EmptyState>}
      {owner.advancesToApprove.length > 0 && (
        <Section title={`Cash advances to decide (${owner.advancesToApprove.length})`}>
          <Table head={["Ref", "Requester", "Beneficiary", "Purpose", "Asked", "Budget", "Status", "Submitted"]}>
            {owner.advancesToApprove.map((x) => (
              <tr key={x.id}>
                <Td>
                  <RowLink href={`/dashboard/finance/advances/${x.id}`}>{advanceRef(x.ref_no)}</RowLink>
                </Td>
                <Td>{x.requester_name}</Td>
                <Td>{x.beneficiary_name}</Td>
                <Td className="max-w-[260px]">
                  <span className="line-clamp-2">{x.purpose}</span>
                  <span className="text-[12px] text-ignite-muted">{x.category_name}</span>
                </Td>
                <Td right>
                  <Money paise={x.requested_paise} />
                </Td>
                <Td>
                  <BudgetFlag check={owner.budgetCheck[x.id]} />
                </Td>
                <Td>
                  <StatusBadge set="approval" status={x.approval_status} />
                </Td>
                <Td>
                  <When value={x.submitted_at} />
                </Td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
      {owner.billsToApprove.length > 0 && (
        <Section title={`Vendor bills to decide (${owner.billsToApprove.length})`}>
          <Table head={["Ref", "Requester", "Vendor", "Invoice", "Gross", "Net", "Budget", "Status"]}>
            {owner.billsToApprove.map((x) => (
              <tr key={x.id}>
                <Td>
                  <RowLink href={`/dashboard/finance/bills/${x.id}`}>{billRef(x.ref_no)}</RowLink>
                  {x.possible_duplicate && <div className="text-[11px] font-semibold text-ignite-danger">possible duplicate</div>}
                </Td>
                <Td>{x.requester_name}</Td>
                <Td>{x.vendor_name}</Td>
                <Td>
                  {x.invoice_no} · <When value={x.invoice_date} />
                </Td>
                <Td right>
                  <Money paise={x.gross_paise} />
                </Td>
                <Td right>
                  <Money paise={x.net_paise} />
                </Td>
                <Td>
                  <BudgetFlag check={owner.budgetCheck[x.id]} />
                </Td>
                <Td>
                  <StatusBadge set="approval" status={x.approval_status} />
                </Td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
      {owner.entriesToVerify.length > 0 && (
        <Section title={`Bills to verify against advances (${owner.entriesToVerify.length})`}>
          <Table head={["Bill", "Advance", "Supplier", "Amount", "Status", "Submitted"]}>
            {owner.entriesToVerify.map((x) => (
              <tr key={x.id}>
                <Td>
                  {entryRef(x.ref_no)}
                  {x.possible_duplicate && <div className="text-[11px] font-semibold text-ignite-danger">possible duplicate</div>}
                </Td>
                <Td>
                  <RowLink href={`/dashboard/finance/advances/${x.advance_id}`}>{advanceRef(x.advance_ref)}</RowLink>
                </Td>
                <Td>{x.supplier}</Td>
                <Td right>
                  <Money paise={x.total_paise} />
                </Td>
                <Td>
                  <StatusBadge set="entry" status={x.status} />
                </Td>
                <Td>
                  <When value={x.created_at} />
                </Td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
      {owner.awaitingDispatch.length > 0 && (
        <Section title="Payment emails not yet sent">
          <Notice>Copy each into an email to Finance, then confirm it was sent on the request.</Notice>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 font-ui text-[14px]">
            {owner.awaitingDispatch.map((x) => (
              <li key={x.id}>
                <RowLink href={x.advance_id ? `/dashboard/finance/advances/${x.advance_id}` : `/dashboard/finance/bills/${x.bill_id}`}>{instructionRef(x.ref_no)}</RowLink> {x.subject} ·{" "}
                <When value={x.generated_at} time />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {owner.paymentsInProgress.length > 0 && (
        <Section title="Payments in progress">
          <Table head={["Request", "Payee", "Amount", "Paid so far", "Status"]}>
            {owner.paymentsInProgress.map((p) => (
              <tr key={p.id}>
                <Td>
                  <RowLink href={`/dashboard/finance/${p.kind === "advance" ? "advances" : "bills"}/${p.id}`}>{p.ref}</RowLink>
                </Td>
                <Td>{p.who}</Td>
                <Td right>
                  <Money paise={p.amount_paise} />
                </Td>
                <Td right>
                  <Money paise={p.paid_paise} />
                </Td>
                <Td>
                  <StatusBadge set="payment" status={p.status} />
                </Td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
      {owner.outstandingAdvances.length > 0 && (
        <Section title="Open advances">
          <Table head={["Advance", "Requester", "Disbursed", "Verified", "Refunded", "Outstanding", "Bills pending", "Status"]}>
            {owner.outstandingAdvances.map((x) => (
              <tr key={x.id}>
                <Td>
                  <RowLink href={`/dashboard/finance/advances/${x.id}`}>{advanceRef(x.ref_no)}</RowLink>
                </Td>
                <Td>{x.requester_name}</Td>
                <Td right>
                  <Money paise={x.totals.disbursed_paise} />
                </Td>
                <Td right>
                  <Money paise={x.totals.verified_paise} />
                </Td>
                <Td right>
                  <Money paise={x.totals.refunds_paise} />
                </Td>
                <Td right>
                  <Money paise={x.totals.outstanding_paise} />
                </Td>
                <Td right>{x.totals.open_entries || ""}</Td>
                <Td>
                  <StatusBadge set="lifecycle" status={x.lifecycle_status} />
                </Td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
    </div>
  );
}

/** Over-budget flag for a request in the queue, with the state of any ask to the Super Admin. */
function BudgetFlag({ check }: { check: { over_paise: number; ask: string | null } | undefined }) {
  if (!check) return null;
  if (!check.over_paise) {
    return <span className="whitespace-nowrap font-ui text-[12px] font-semibold text-ignite-success">✓ Within budget</span>;
  }
  return (
    <span className="flex flex-col gap-0.5">
      <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full bg-ignite-danger px-2 py-0.5 font-ui text-[11px] font-bold text-white">
        ▲ Over by {formatINR(check.over_paise)}
      </span>
      {check.ask && <span className="font-ui text-[11px] text-ignite-muted">Extra budget: {statusLabel("budget_request", check.ask).toLowerCase()}</span>}
    </span>
  );
}
