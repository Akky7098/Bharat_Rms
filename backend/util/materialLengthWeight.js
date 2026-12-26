// Steel density: 7,850 kg/m3. Dimensions are mm unless an explicit unit says otherwise.
const roundFactor = 0.000006165;
const mm = (value, unit) => Number(value) * (/^(?:in|inch|inches|")$/i.test(unit || '') ? 25.4 : /^cm$/i.test(unit || '') ? 10 : 1);
function materialLengthWeight(text) {
  text = String(text || "").replace(/[Øø⌀Φφ∅]/g, " DIA ");
  const length = text.match(/\b(?:QTY|QUANTITY|TOTAL\s+LENGTH|LENGTH)\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(MTRS?|MET(?:ER|RE)S?|M)\b/i)
    || text.match(/=\s*(\d+(?:\.\d+)?)\s*(MTRS?|MET(?:ER|RE)S?|M)\b/i);
  if (!length) return null;
  const round = text.match(/(?:\bDIA(?:METER)?\s*[:=-]?\s*|Ø\s*)(\d+(?:\.\d+)?)\s*(MM|CM|INCHES|INCH|IN|")?/i)
    || text.match(/\b(\d+(?:\.\d+)?)\s*(MM|CM|INCHES|INCH|IN|")?\s*DIA\b/i);
  if (!round) return null;
  const diameterMM = mm(round[1], round[2]);
  const lengthMM = Number(length[1]) * 1000;
  const quantityKG = Number((diameterMM ** 2 * lengthMM * roundFactor).toFixed(3));
  return quantityKG > 0 ? { quantityKG, source: 'CALCULATED_TOTAL_LENGTH', shape: 'ROUND', pieces: null, weightPerPieceKG: null, dimensions: { diameterMM, lengthMM } } : null;
}
module.exports = { materialLengthWeight };
