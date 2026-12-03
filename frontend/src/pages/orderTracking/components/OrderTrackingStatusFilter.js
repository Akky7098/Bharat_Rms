import React, { useEffect, useRef } from "react";

const OPTIONS = [["planning", "Planning"], ["under_casting", "Under Casting"], ["rolling_planning", "Rolling Planning"], ["rolling", "Rolling"], ["forging_planning", "Forging Planning"], ["forging", "Forging"], ["pit_cooling", "Pit Cooling"], ["inspection", "Inspection"], ["annealing", "Annealing"], ["normalizing", "Normalizing"], ["quenching", "Quenching"], ["tempering", "Tempering"], ["end_cutting_mill_inspection", "Mill Inspection"], ["bharat_inspection", "Bharat Inspection"], ["cutting", "Cutting"], ["machining", "Machining"], ["ready_for_dispatch", "Ready for Dispatch"], ["loading", "Loading"], ["shipped", "Shipped"], ["out_for_delivery", "Out for Delivery"], ["delivered", "Delivered"], ["on_hold", "On Hold"], ["cancelled", "Cancelled"]];

export default function OrderTrackingStatusFilter({ value = "", onChange }) {
  const root = useRef(null);
  const selected = value.split(",").filter(Boolean);
  useEffect(() => {
    const close = event => {
      if (root.current && !root.current.contains(event.target)) root.current.open = false;
    };
    const escape = event => { if (event.key === "Escape" && root.current?.open) { root.current.open = false; root.current.querySelector("summary")?.focus(); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, []);
  const toggle = status => onChange(selected.includes(status) ? selected.filter(item => item !== status).join(",") : [...selected, status].join(","));
  return (
    <details className="ot-status-filter" ref={root}>
      <summary aria-label="Filter order statuses">{selected.length ? `${selected.length} ${selected.length === 1 ? "status" : "statuses"} selected` : "All Statuses"}<span aria-hidden="true">▾</span></summary>
      <div className="ot-status-filter__menu" role="group" aria-label="Order statuses">
        <label><input type="checkbox" checked={!selected.length} onChange={() => onChange("")} />All Statuses</label>
        {OPTIONS.map(([status, label]) => <label key={status}><input type="checkbox" checked={selected.includes(status)} onChange={() => toggle(status)} />{label}</label>)}
        <button type="button" onClick={() => { root.current.open = false; root.current.querySelector("summary")?.focus(); }}>Done</button>
      </div>
    </details>
  );
}
