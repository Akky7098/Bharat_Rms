import { getSteelFilterOptions, mergeSteelCatalog } from './steelGradeFilters';

test('categories and grades are available before API metadata loads', () => {
  const options = getSteelFilterOptions(undefined, '');
  expect(options.categories).toContain('tool_and_die_steel');
  expect(options.categories).toContain('alloy_steel');
  expect(options.grades).toContain('EN19');
  expect(options.grades).toContain('DIN 1.2379/D2');
});

test('selecting category immediately restricts grades without another request', () => {
  const options = getSteelFilterOptions({}, 'tool_and_die_steel', ['EN19']);
  expect(options.grades).toContain('DIN 1.2379/D2');
  expect(options.grades).not.toContain('EN19');
});

test('missing or malformed config preserves fallback, valid config updates it', () => {
  expect(mergeSteelCatalog({ alloy_steel: null }).alloy_steel).toContain('EN19');
  expect(mergeSteelCatalog({ alloy_steel: ['CUSTOM123'] }).alloy_steel).toEqual(['CUSTOM123']);
});

test('list-discovered grades supplement all grades and never remove the catalogue', () => {
  const options = getSteelFilterOptions({}, '', ['CUSTOM123', 'EN19']);
  expect(options.grades).toContain('CUSTOM123');
  expect(options.grades.filter(value => value === 'EN19')).toHaveLength(1);
});
