import {materialProgress, hasPartialProgress, quantityText} from "./partialProgress";
import { formatDate, formatOrderDate, formatMaterial, getOrderHealth, prettyOrderType, prettyProcessType, prettySupplyCondition } from './orderTrackingUtils';

export function buildTrackingDetailReport(tracking) {
  const transport = tracking.transporter || {};
  const health = getOrderHealth(tracking);
  const details = [
    ['Customer', tracking.companyName],
    ['Tracking', tracking.trackingNumber],
    ['PO', tracking.poNumber],
    ['SO', tracking.salesOrderNo],
    ['Order / Approval', formatOrderDate(tracking)],
    ['Order type', prettyOrderType(tracking.orderType)],
    ['Process', prettyProcessType(tracking.processType)],
    ['Supply condition', prettySupplyCondition(tracking.supplyCondition)],
    ['Sales person', tracking.salesPersonName],
    ['Customer contact', [tracking.contactPersonName, tracking.contactPersonNumber].filter(Boolean).join(' / ')],
    ['Material', formatMaterial(tracking.material)],
    ['Transporter', transport.transporterName],
    ['Vehicle', transport.vehicleNumber],
    ['LR', transport.lrNumber],
    ['Driver', [transport.driverName, transport.driverPhone].filter(Boolean).join(' / ')],
  ].filter(([, value]) => value);
  return {
    title: `Order Tracking - ${tracking.trackingNumber || tracking.companyName || 'Detail'}`,
    filters: details.map(([label, value]) => `${label}: ${value}`).join(' · '),
    summary: [
      ['Current stage', tracking.currentStatusLabel || tracking.currentStatus || '—'],
      ['Order health', health.label],
      ['Estimated ready', formatDate(tracking.estimatedReadyDate)],
      ['Estimated delivery', formatDate(tracking.estimatedDeliveryDate)],
    ],
    columns: ['Stage', 'Status', 'Original plan', 'Current plan', 'Completed', 'Completed by', 'Comments'],
    rows: [...(tracking.milestones || [])].sort((a, b) => Number(a.sequence || 0) - Number(b.sequence || 0)).map(stage => [
      stage.label || stage.code || '—',
      hasPartialProgress(stage) ? 'Partially completed' : stage.isCurrent ? 'Current' : stage.status || 'pending',
      formatDate(stage.originalEstimatedDate || stage.estimatedDate),
      formatDate(stage.estimatedDate),
      formatDate(stage.actualDate),
      stage.completedBy?.name || '—',
      [stage.comment, stage.estimatedDateComment, ...materialProgress(tracking,stage).map(item => `${item.description}: ${quantityText(item.completed)} / ${quantityText(item.quantity)} ${item.unit} completed; ${quantityText(item.remaining)} ${item.unit} remaining${item.weightKG == null ? '; weight unavailable' : `; total weight ${quantityText(item.weightKG)} KG (${item.weightSource})`}`), ...(stage.partialEntries || []).map(event => `${event.reversed ? 'REVERSED ' : ''}${event.createdAt} · ${event.performedBy?.name || 'User'} · ${(event.items || []).map(line=>`${line.itemId}: ${line.quantity}`).join(', ')} · ${event.comment || ''}`)].filter(Boolean).join('\n'),
    ]),
  };
}
