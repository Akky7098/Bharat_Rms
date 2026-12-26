import React from "react";
import OrderTrackingMultiFilter from "./OrderTrackingMultiFilter";

const OPTIONS = [["planning", "Planning"], ["under_casting", "Under Casting"], ["rolling_planning", "Rolling Planning"], ["rolling", "Rolling"], ["forging_planning", "Forging Planning"], ["forging", "Forging"], ["pit_cooling", "Pit Cooling"], ["inspection", "Inspection"], ["annealing", "Annealing"], ["normalizing", "Normalizing"], ["quenching", "Quenching"], ["tempering", "Tempering"], ["end_cutting_mill_inspection", "Mill Inspection"], ["bharat_inspection", "Bharat Inspection"], ["cutting", "Cutting"], ["machining", "Machining"], ["ready_for_dispatch", "Ready for Dispatch"], ["loading", "Loading"], ["shipped", "Shipped"], ["out_for_delivery", "Out for Delivery"], ["delivered", "Delivered"], ["on_hold", "On Hold"], ["cancelled", "Cancelled"]];

export default function OrderTrackingStatusFilter(props) {
  return <OrderTrackingMultiFilter {...props} options={OPTIONS} allLabel="All Statuses" singular="status" plural="statuses" label="Order statuses" />;
}
