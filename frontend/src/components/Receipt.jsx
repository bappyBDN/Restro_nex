import { useAuth } from "../lib/auth";
import { dateTime, METHOD_LABEL, tk } from "../lib/format";
import { Modal } from "./ui";

const L = (a, b, w = 40) => a + " ".repeat(Math.max(1, w - a.length - b.length)) + b;

export default function Receipt({ inv, onClose }) {
  const { me } = useAuth();
  const lines = [
    me.tenant.name.toUpperCase(),
    me.branch.address || me.branch.name,
    me.tenant.bin_no ? `BIN: ${me.tenant.bin_no}` : "",
    "TAX INVOICE (Mushak 6.3 style)",
    "-".repeat(40),
    `Invoice : ${inv.serial}`,
    `Date    : ${dateTime(inv.finalized_at)}`,
    `${inv.table_label ? "Table   : " + inv.table_label : "Type    : " + inv.channel}`,
    inv.customer ? `Member  : ${inv.customer.name || ""} (${inv.customer.code})` : "",
    "-".repeat(40),
    ...inv.lines.map((l) => L(`${l.qty} x ${l.description}`.slice(0, 28), tk(l.line_total_paisa))),
    "-".repeat(40),
    L("Subtotal", tk(inv.subtotal_paisa)),
    ...inv.adjustments.map((a) => L(a.description.slice(0, 28), "-" + tk(a.amount_paisa))),
    inv.service_charge_paisa ? L(`Service charge ${inv.service_charge_bp / 100}%`, tk(inv.service_charge_paisa)) : "",
    L(`VAT ${inv.vat_rate_bp / 100}%`, tk(inv.vat_paisa)),
    L("Rounding", tk(inv.rounding_paisa)),
    L("TOTAL", tk(inv.total_paisa)),
    ...inv.payments.flatMap((p) => [L(METHOD_LABEL[p.method] + (p.reference ? ` ${p.reference}` : ""), tk(p.amount_paisa)),
      p.change_paisa ? L("  Change", tk(p.change_paisa)) : ""]),
    "-".repeat(40),
    `Hash ${inv.hash} · prev ${inv.prev_hash}`,
    me.branch.receipt_footer || "Thank you · ধন্যবাদ",
  ].filter(Boolean);
  return (
    <Modal title="Tax invoice" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn pri" onClick={() => window.print()}>Print</button></>}>
      <div className="receipt">{lines.join("\n")}</div>
    </Modal>
  );
}
