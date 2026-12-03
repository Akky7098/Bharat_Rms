import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import OrderTrackingStatusFilter from './OrderTrackingStatusFilter';

function Filter() {
  const [value, setValue] = useState('');
  return <OrderTrackingStatusFilter value={value} onChange={setValue} />;
}
test('keeps several status checkboxes selected and can clear them', () => {
  render(<Filter />);
  fireEvent.click(screen.getByLabelText('Cutting'));
  fireEvent.click(screen.getByLabelText('Machining'));
  fireEvent.click(screen.getByLabelText('Shipped'));
  expect(screen.getByText('3 statuses selected')).toBeInTheDocument();
  expect(screen.getByLabelText('Cutting')).toBeChecked();
  expect(screen.getByLabelText('Machining')).toBeChecked();
  fireEvent.click(screen.getByLabelText('Cutting'));
  expect(screen.getByText('2 statuses selected')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('All Statuses', { selector: 'input' }));
  expect(screen.getByLabelText('All Statuses', { selector: 'input' })).toBeChecked();
  expect(screen.getByLabelText('Machining')).not.toBeChecked();
});
