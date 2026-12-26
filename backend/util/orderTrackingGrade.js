const catalog = require('../constants/productGrades');
const { materialGrade } = require('../services/bharat-ai/reports/materialGrade');
const { canonicalGrade } = require('../services/bharat-ai/context/gradeIdentifier');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const extras = { 'DIN 1.2080/D3 (HCHCR)': ['HCHCR'], EN19: ['42CRMO4'], EN8: ['EN8D'] };
const aliases = label => [...new Set([...label.replace(/\([^)]*\)/g, '').split('/').map(v => canonicalGrade(v.trim())), ...(extras[label] || [])].filter(Boolean))];
const aliasPattern = value => {
  const grade = canonicalGrade(value);
  const escaped = escape(grade);
  const flexible = /^DIN1\.\d{4}$/.test(grade) ? `(?:DIN[\\s.-]*)?${escaped.slice(3)}` : /^S\d{2,4}QL\d*$/.test(grade) ? escaped.replace(/^S(\d+)(QL)/, 'S[\\s-]*$1[\\s-]*$2') : escaped.replace(/^(EN|H|DB|DIN|AISI|SAE)(?=\d)/, '$1[\\s-]*');
  return `(?:^|[^A-Z0-9${/^(?:DIN|\d)/.test(grade) ? "." : ""}])${flexible}(?=$|[^A-Z0-9.])`;
};
const trackingGradePattern = value => {
  if (!value || String(value).length > 80 || !/^[\w\s.+/()-]+$/.test(value)) throw new Error('Invalid grade filter');
  const wanted = canonicalGrade(value);
  const label = Object.values(catalog).flat().find(label => label === value || aliases(label).includes(wanted));
  return new RegExp((label ? aliases(label) : [wanted]).map(aliasPattern).join('|'), 'i');
};
const categoryPattern = category => {
  if (!Object.hasOwn(catalog, category)) throw new Error('Invalid steel category');
  const values = [...catalog[category].flatMap(aliases), ...(category === 'carbon_steel' ? ['MS'] : [])];
  return new RegExp(values.map(aliasPattern).join('|') || '(?!)', 'i');
};
// Discover catalogue aliases and extra designations used in legacy material text.
const discoverGrades = values => {
  const text = values.map(value => String(value || "")).join("\n");
  const found = new Set();
  for (const label of Object.values(catalog).flat()) {
    if (!label.includes("(NLMK)") && trackingGradePattern(label).test(text)) found.add(label);
  }
  const tokens = text.match(/\b(?:DIN[\s.-]*1\.\d{4}|1\.\d{4}|EN[\s-]*\d{1,3}[A-Z]?|H[\s-]*1[123]|DB[\s-]*6|HCHCR|P20(?:\s*\+\s*(?:NI|HH))?|M(?:2|35|42)|D[23]|C45|MS|SS(?:\s*\d{3}[A-Z]?)?|(?:16|20)MNCR5|42CRMO4|SCM420|S355J2|ST52\.3|SAE\s*\d{4}|AISI\s*\d{4})\b/gi) || [];
  for (const token of tokens) found.add(canonicalGrade(token));
  // Legacy orders also contain non-catalogue grades, including letter-only RCS
  // and multiple numbered material entries saved on one line.
  for (const match of text.matchAll(/\b(?:RCS|S\s*\d{2,4}\s*QL\d*)\b/gi)) {
    found.add(canonicalGrade(match[0]));
  }
  const materialStarts = /(?:^|\n|;|\s\d+\s*[.)]\s*)([A-Z][A-Z0-9.+-]*\d[A-Z0-9.+-]*)(?=\s*(?:[-–—,/]|DIA\b|[Øø⌀Φφ]|\s+\d))/gi;
  for (const match of text.matchAll(materialStarts)) {
    if (!/^(?:QTY|DIA|MM|KG|PCS|NOS|RS)/i.test(match[1])) {
      found.add(canonicalGrade(match[1]));
    }
  }
  for (const line of text.split(/\r?\n|;/)) {
    const { grade } = materialGrade({ original: line });
    if (grade) found.add(grade);
  }
  return [...found].sort();
};
const extractTrackingGrades = discoverGrades;
const buildGradeCatalog = values => {
  const grouped = Object.fromEntries(Object.entries(catalog).map(([key, values]) => [key, [...values]]));
  for (const grade of discoverGrades(values)) {
    let categories = categoriesForMaterial(grade);
    if (grade === "MS") categories = ["carbon_steel"];
    if (!categories.length) categories = ["other"];
    for (const category of categories) grouped[category].push(grade);
  }
  return Object.fromEntries(Object.entries(grouped).map(([key, values]) => [key, [...new Set(values)].sort()]));
};
const categoriesForMaterial = value => Object.keys(catalog).filter(key => key !== 'other' && categoryPattern(key).test(String(value || '')));
module.exports = { extractTrackingGrades, trackingGradePattern, categoryPattern, categoriesForMaterial, buildGradeCatalog, catalog };
