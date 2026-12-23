import axios from 'axios';
import { getOrderTrackingList } from './orderTrackingService';
jest.mock('axios');

beforeEach(() => jest.clearAllMocks());
test('sends grade/category and accepts confirmed server filters', async () => {
  const filters = { grade: '16MnCr5', steelCategory: 'alloy_steel' };
  axios.get.mockResolvedValue({ data: { data: { appliedFilters: filters, items: [] } } });
  const result = await getOrderTrackingList(filters);
  expect(axios.get.mock.calls[0][1].params).toEqual(filters);
  expect(result.data.items).toEqual([]);
});
test('rejects unfiltered rows returned by an older backend', async () => {
  axios.get.mockResolvedValue({ data: { data: { items: [{material: {grade: 'M2'}}] } } });
  await expect(getOrderTrackingList({ grade: '16MnCr5', steelCategory: 'alloy_steel' })).rejects.toThrow('Deploy the updated backend');
});
test('normal unfiltered browsing remains compatible', async () => {
  axios.get.mockResolvedValue({ data: { data: { items: [] } } });
  await expect(getOrderTrackingList({ page: 1 })).resolves.toEqual({ data: { items: [] } });
});
