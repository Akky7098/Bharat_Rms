import {getTrackingQuantities} from "../../../services/orderTrackingService";
import StageQuantityCard from "./StageQuantityCard";
import {hasPartialProgress, headerWeightSummary, quantityText} from "../partialProgress";
import React, { useEffect, useRef, useState } from "react";
import { saveReport } from "../../../services/reportExportService";
import { buildTrackingDetailReport } from "../orderTrackingDetailReport";

import {
  ArrowLeft,
  CalendarCheck2,
  CalendarDays,
  PackageCheck,
  RefreshCw,
  Route,
  Truck,
  UserRound,
} from "lucide-react";

import OrderTrackingJourneyStrip from "./OrderTrackingJourneyStrip";
import OrderTrackingTimeline from "./OrderTrackingTimeline";
import OrderTrackingMetaCard from "./OrderTrackingMetaCard";
import OrderTrackingTransportCard from "./OrderTrackingTransportCard";

import {
  formatDate,
  formatOrderDate,
  getCurrentMilestone,
  getOrderHealth,
  getStatusMeta,
  prettyOrderType,
  prettyProcessType,
  prettySupplyCondition,
} from "../orderTrackingUtils";

const MetricCard = ({
  icon: Icon,
  label,
  value,
  hint,
}) => (
  <div className="ot-metric-card">
    <div className="ot-metric-card__icon">
      <Icon size={17} />
    </div>

    <div>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{hint}</small>
    </div>
  </div>
);

const OrderTrackingDetail = ({
  tracking,
  loading,
  refreshing,
  onBack,
  onRefresh,
  onUpdated,
}) => {
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [previewWeight, setPreviewWeight] = useState(null);
  const heroRef = useRef(null);
  const [compactHeader, setCompactHeader] = useState(false);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    let scroller = hero.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const target = scroller || window;
    // Hysteresis avoids oscillation when the header's height changes.
    const collapseAt = Math.max(180, hero.offsetHeight + 40);
    const update = () => {
      const top = scroller ? scroller.scrollTop : window.scrollY;
      setCompactHeader(current => top <= 24 ? false : top >= collapseAt ? true : current);
    };
    setCompactHeader(false);
    update();
    target.addEventListener("scroll", update, { passive: true });
    return () => target.removeEventListener("scroll", update);
  }, [tracking?._id, loading]);
  useEffect(() => {
    let live = true;
    setPreviewWeight(null);
    if (!tracking || tracking.partialMaterial?.items?.length || tracking.parsedMaterialItems?.length) return;
    const stage = getCurrentMilestone(tracking);
    if (!stage?._id || stage.code === 'planning' || stage.status === 'skipped') return;
    // Compatibility with deployed detail APIs that do not yet include parsed weights.
    getTrackingQuantities(tracking._id, stage._id).then(result => {
      if (live) setPreviewWeight({trackingId:tracking._id,stageId:stage._id,items:result.items});
    }).catch(() => {});
    return () => { live = false; };
  }, [tracking]);

  const downloadPdf = async () => {
    if (!tracking || downloadingPdf) return;
    setDownloadingPdf(true);
    setDownloadError("");
    try {
      await saveReport(buildTrackingDetailReport(tracking), "pdf");
    } catch (error) {
      setDownloadError(error.message || "Unable to download PDF. Please try again.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (loading || !tracking) {
    return (
      <div className="ot-detail-loading">
        <div className="ot-loader ot-loader--large" />

        <strong>
          Loading order journey...
        </strong>

        <button
          type="button"
          className="ot-btn ot-btn--secondary"
          onClick={onBack}
        >
          <ArrowLeft size={16} />
          Back to Orders
        </button>
      </div>
    );
  }

  const currentMilestone =
    getCurrentMilestone(
      tracking
    );

  const statusMeta =
    getStatusMeta(
      tracking.currentStatus
    );

  const health =
    getOrderHealth(
      tracking
    );

  const headerWeight = headerWeightSummary(previewWeight?.trackingId === tracking._id && previewWeight?.stageId === currentMilestone?._id ? {...tracking,parsedMaterialItems:previewWeight.items} : tracking, currentMilestone);

  return (
    <div className="ot-detail">
      {downloadError && <div className="ot-alert ot-alert--error" role="alert">{downloadError}</div>}

      <section ref={heroRef} className={`ot-detail-hero${compactHeader ? " ot-detail-hero--compact" : ""}`}>
      <header className="ot-detail-nav">
        <button
          type="button"
          className="ot-back"
          onClick={onBack}
        >
          <ArrowLeft size={17} />
          All Orders
        </button>

        <div className="ot-detail-nav-actions">
        <button
          type="button"
          className="ot-btn ot-btn--secondary"
          onClick={onRefresh}
          disabled={refreshing}
        >
          <RefreshCw
            size={15}
            className={
              refreshing
                ? "ot-spin"
                : ""
            }
          />
          Refresh
        </button>
        </div>
      </header>

        <div className="ot-detail-hero__main">
          <div className="ot-detail-hero__badges">
            <span className="ot-track-number">
              {tracking.trackingNumber}
            </span>

            <span
              className={`ot-status-pill ${statusMeta.className}`}
            >
              <i />
              {tracking.currentStatusLabel ||
                statusMeta.label}
            </span>

            {(tracking.milestones || []).some(hasPartialProgress) ? <span className="ot-partial-badge">Partial material progress</span> : null}
            <span className="ot-order-type ot-order-type--hero">
  {prettyOrderType(
    tracking.orderType
  )}
</span>
          </div>

          <h1>
            {tracking.companyName}
          </h1>

          <div className="ot-detail-hero__meta">
            <span>
              PO{" "}
              <strong>
                {tracking.poNumber ||
                  "—"}
              </strong>
            </span>

            <i>•</i>

            <span>
              SO{" "}
              <strong>
                {tracking.salesOrderNo ||
                  "—"}
              </strong>
            </span>

            <i>•</i>

            <span>
              <CalendarDays size={12} />
              Order / Approval{" "}
              <strong>
                {formatOrderDate(
                  tracking
                )}
              </strong>
            </span>

            <i>•</i>

            <span>
              {prettySupplyCondition(
                tracking.supplyCondition
              )}
            </span>

            <i>•</i>

            <span>
              {prettyProcessType(
                tracking.processType
              )}
            </span>
          </div>


        </div>

        <div
          className={`ot-health-card ${health.className}`}
        >
          <span>
            ORDER HEALTH
          </span>

          <strong>
            {health.label}
          </strong>

          <small>
            {health.description}
          </small>
        </div>

        <div className="ot-current-banner">
          <div className="ot-sales-owner">
            <div className="ot-sales-owner__avatar">
              <UserRound size={15} />
            </div>

            <div>
              <span>
                SALES OWNER
              </span>

              <strong>
                {tracking.salesPersonName ||
                  "Not assigned"}
              </strong>

              {tracking.salesPersonEmail ? (
                <small>
                  {tracking.salesPersonEmail}
                </small>
              ) : null}
            </div>
          </div>
          <div className="ot-current-banner__icon">
            <Route size={22} />
          </div>

          <div className="ot-current-banner__content">
            <span>
              CURRENT STAGE
            </span>

            <strong>
              {currentMilestone?.label ||
                tracking.currentStatusLabel ||
                "Planning"}
            </strong>

            <small>
              {currentMilestone?.estimatedDate
                ? `Estimated ${formatDate(
                    currentMilestone.estimatedDate
                  )}`
                : "Estimated date not available"}
            </small>
          </div>

          <div className="ot-header-quantities" aria-label="Current stage quantities">
            <div className="ot-header-quantities__ready">Ready<strong>{headerWeight ? `${quantityText(headerWeight.completed)} KG` : !(currentMilestone?.partialEntries || []).some(entry=>!entry.reversed) && !currentMilestone?.actualDate ? '0 KG' : 'Weight unavailable'}</strong></div>
            <div className="ot-header-quantities__left">Left<strong>{headerWeight ? `${quantityText(headerWeight.remaining)} KG` : 'Weight unavailable'}</strong></div>
          </div>
          <div className="ot-current-banner__progress">
            <strong>
              {tracking.progressPercentage ||
                0}
              %
            </strong>

            <span>
              complete
            </span>
          </div>
        </div>

      </section>

      <OrderTrackingJourneyStrip
        tracking={tracking}
      />

      <section className="ot-metrics">
        <MetricCard
          icon={PackageCheck}
          label="Ready for Dispatch"
          value={formatDate(
            tracking.actualReadyDate ||
              tracking.estimatedReadyDate
          )}
          hint={
            tracking.actualReadyDate
              ? "Actual"
              : "Estimated"
          }
        />

        <MetricCard
          icon={Truck}
          label="Loading"
          value={formatDate(
            tracking.actualLoadingDate ||
              tracking.estimatedLoadingDate
          )}
          hint={
            tracking.actualLoadingDate
              ? "Actual"
              : "Estimated"
          }
        />

        <MetricCard
          icon={Route}
          label="Shipped"
          value={formatDate(
            tracking.actualShipDate ||
              tracking.estimatedShipDate
          )}
          hint={
            tracking.actualShipDate
              ? "Actual"
              : "Estimated"
          }
        />

        <MetricCard
          icon={CalendarCheck2}
          label="Delivered"
          value={formatDate(
            tracking.actualDeliveryDate ||
              tracking.estimatedDeliveryDate
          )}
          hint={
            tracking.actualDeliveryDate
              ? "Actual"
              : "Estimated"
          }
        />
      </section>

      <section className="ot-detail-grid">
        <main>
          <OrderTrackingTimeline
            tracking={tracking}
            onUpdated={onUpdated}
          />
        </main>

        <aside className="ot-detail-side">
          <OrderTrackingMetaCard
            onDownloadPdf={downloadPdf}
            downloadingPdf={downloadingPdf}
            tracking={tracking}
          />

          <StageQuantityCard tracking={tracking} />
          <OrderTrackingTransportCard
            tracking={tracking}
            onUpdated={onUpdated}
          />
        </aside>
      </section>
    </div>
  );
};

export default OrderTrackingDetail;


