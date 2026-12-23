import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import OrderTrackingMetaCard, { getLinkedSalesOrderPdfUrl } from './OrderTrackingMetaCard';

test('separately names tracking download and exact linked sales order PDF', () => {
  const download = jest.fn();
  render(<OrderTrackingMetaCard tracking={{ material: {}, salesOrderPdf: {fileUrl: 'https://example.com/exact-order.pdf'} }} onDownloadPdf={download} />);
  fireEvent.click(screen.getByRole('button', {name: 'Download order tracking PDF'}));
  expect(download).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', {name: 'Open linked sales order PDF'})).toHaveAttribute('href', 'https://example.com/exact-order.pdf');
  expect(screen.getByText('Order Tracking PDF')).toBeInTheDocument();
});
test('missing PDF is disabled without substituting another order', () => {
  render(<OrderTrackingMetaCard tracking={{material: {}}} />);
  expect(screen.getByRole('button', {name: /Sales Order PDF unavailable/})).toBeDisabled();
});
test('resolves relative PDF paths and preserves existing query parameters', () => {
  const url = new URL(getLinkedSalesOrderPdfUrl({ fileUrl: '/uploads/exact.pdf?view=1', updatedAt: '2026-12-23' }));
  expect(url.pathname).toBe('/uploads/exact.pdf');
  expect(url.searchParams.get('view')).toBe('1');
  expect(url.searchParams.get('t')).toBe('2026-12-23');
  expect(getLinkedSalesOrderPdfUrl({fileUrl:'javascript:alert(1)'})).toBe('');
});
