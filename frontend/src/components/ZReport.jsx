import { METHOD_LABEL, tk } from "../lib/format";
import { useLang } from "../lib/i18n";
import { Modal } from "./ui";

/** End-of-day Z report (GET /reports/z — allowed for reports.sales or shift.manage). */
export default function ZReport({ z, onClose }) {
  const { t } = useLang();
  const s = z.totals;
  return (
    <Modal title={t("z_title", { d: z.date })} onClose={onClose} footer={<><button className="btn" onClick={() => window.print()}>{t("print")}</button><button className="btn pri" onClick={onClose}>{t("close")}</button></>}>
      <div className="receipt">{[
        `Invoices        ${z.first_invoice || "—"} → ${z.last_invoice || "—"}`, `Bills           ${s.invoices}`,
        `Gross sales     ${tk(s.gross_paisa)}`, `Discounts      -${tk(s.discount_paisa)}`, `Net sales       ${tk(s.net_paisa)}`,
        `Service charge  ${tk(s.service_charge_paisa)}`, `VAT             ${tk(s.vat_paisa)}`, `Collected       ${tk(s.collected_paisa)}`,
        "------------------------------------",
        ...z.payments.map((p) => `${(METHOD_LABEL[p.method] || p.method).padEnd(15)} ${tk(p.amount_paisa)} (${p.count})`),
        "------------------------------------", `Voided items    ${z.voids.count} · ${tk(z.voids.value_paisa)}`,
      ].join("\n")}</div>
    </Modal>
  );
}
