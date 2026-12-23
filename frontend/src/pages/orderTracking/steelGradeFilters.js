import defaultCatalog from '../../constants/steelGradeCatalog.json';

// Keep filters usable during loading and when an older list API omits metadata.
export const mergeSteelCatalog = config => {
  const valid = Object.fromEntries(Object.entries(config || {}).filter(([, values]) =>
    Array.isArray(values) && values.every(value => typeof value === 'string')
  ));
  return { ...defaultCatalog, ...valid };
};

export const getSteelFilterOptions = (config, category, discoveredGrades = []) => {
  const catalog = mergeSteelCatalog(config);
  const categories = Object.keys(catalog);
  const grades = category
    ? catalog[category] || []
    : [...Object.values(catalog).flat(), ...discoveredGrades];
  return { categories, grades: [...new Set(grades.filter(value => typeof value === 'string' && value.trim()))].sort() };
};
