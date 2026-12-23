import React from "react";

import {
  Factory,
  FileDown,
  Loader2,
  MapPin,
  Package,
  UserRound,
} from "lucide-react";

import {
  formatMaterial,
  prettyProcessType,
  prettySupplyCondition,
} from "../orderTrackingUtils";

const MetaRow = ({
  icon: Icon,
  label,
  value,
  sub,
}) => (
  <div className="ot-side-row">
    <div className="ot-side-row__icon">
      <Icon size={15} />
    </div>

    <div>
      <span>{label}</span>
      <strong>
        {value || "—"}
      </strong>

      {sub ? (
        <small>{sub}</small>
      ) : null}
    </div>
  </div>
);

export const getLinkedSalesOrderPdfUrl = pdf => {
  if (!pdf?.fileUrl) return "";
  try {
    const backend = process.env.REACT_APP_BACKEND_URL || "https://bharatspecialsteels.bharatspecialsteels.com";
    const url = new URL(pdf.fileUrl, `${backend.replace(/\/+$/, "")}/`);
    if (!["https:", "http:"].includes(url.protocol)) return "";
    if (pdf.updatedAt) url.searchParams.set("t", pdf.updatedAt);
    return url.href;
  } catch { return ""; }
};

const OrderTrackingMetaCard = ({
  tracking,
  onDownloadPdf,
  downloadingPdf = false,
}) => {
  const salesOrderPdfUrl = getLinkedSalesOrderPdfUrl(tracking.salesOrderPdf);
  return (
  <section className="ot-side-card">
    <div className="ot-side-card__head ot-summary-head">
      <div>
        <span className="ot-eyebrow">
          ORDER SUMMARY
        </span>

        <h3>
          Order Details
        </h3>
      </div>
      <div className="ot-summary-documents">
      <button type="button" className="ot-btn ot-summary-pdf" onClick={onDownloadPdf} disabled={downloadingPdf} aria-label="Download order tracking PDF">
        {downloadingPdf ? <Loader2 size={16} className="ot-spin" /> : <FileDown size={16} />}
        {downloadingPdf ? "Preparing…" : "Order Tracking PDF"}
      </button>
      {salesOrderPdfUrl ? (
        <a className="ot-btn ot-summary-pdf" href={salesOrderPdfUrl} target="_blank" rel="noreferrer" aria-label="Open linked sales order PDF">
          <FileDown size={16} /> Sales Order PDF
        </a>
      ) : (
        <button type="button" className="ot-btn ot-summary-pdf" disabled title="No PDF is available for the linked sales order">
          <FileDown size={16} /> Sales Order PDF unavailable
        </button>
      )}
      </div>
    </div>

    <div className="ot-side-card__body">
      <MetaRow
        icon={Factory}
        label="Supply Condition"
        value={prettySupplyCondition(
          tracking.supplyCondition
        )}
        sub={prettyProcessType(
          tracking.processType
        )}
      />

      <MetaRow
        icon={Package}
        label="Material"
        value={formatMaterial(
          tracking.material
        )}
      />

      <MetaRow
        icon={UserRound}
        label="Sales Person"
        value={
          tracking.salesPersonName ||
          "Not assigned"
        }
        sub={
          tracking.salesPersonEmail ||
          ""
        }
      />

      <MetaRow
        icon={UserRound}
        label="Customer Contact"
        value={
          tracking.contactPersonName
        }
        sub={
          tracking.contactPersonNumber
        }
      />

      <MetaRow
        icon={MapPin}
        label="Shipping Address"
        value={
          tracking.shippingAddress
        }
      />
    </div>
  </section>
  );
};

export default OrderTrackingMetaCard;
