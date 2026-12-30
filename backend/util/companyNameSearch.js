
"use strict";

const MAX_SEARCH_LENGTH = 200;

/**
 * Normalize company names by removing spaces,
 * punctuation, special characters and case differences.
 */
const normalizeCompanyName = (value) => {
  if (typeof value !== "string") return "";

  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
};

/**
 * Calculate edit distance, including adjacent
 * character transpositions.
 */
const getEditDistance = (first, second) => {
  const m = first.length;
  const n = second.length;

  const dp = Array.from(
    { length: m + 1 },
    () => new Array(n + 1).fill(0)
  );

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = first[i - 1] === second[j - 1] ? 0 : 1;

      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );

      if (
        i > 1 &&
        j > 1 &&
        first[i - 1] === second[j - 2] &&
        first[i - 2] === second[j - 1]
      ) {
        dp[i][j] = Math.min(
          dp[i][j],
          dp[i - 2][j - 2] + 1
        );
      }
    }
  }

  return dp[m][n];
};

/**
 * Restrict fuzzy matching for short search terms
 * to prevent excessive unrelated results.
 */
const getAllowedDistance = (length) => {
  if (length < 4) return 0;
  if (length <= 7) return 1;
  if (length <= 12) return 2;

  return 3;
};

/**
 * Check exact, partial and typo-tolerant matches.
 */
const isNormalizedMatch = (company, search) => {
  if (!company || !search) return false;

  // Exact and partial matches.
  if (company === search || company.includes(search)) {
    return true;
  }

  const allowedDistance = getAllowedDistance(search.length);

  if (!allowedDistance) return false;

  // Complete company name with spelling mistakes.
  if (
    Math.abs(company.length - search.length) <= allowedDistance &&
    getEditDistance(company, search) <= allowedDistance
  ) {
    return true;
  }

  // Partial company name with spelling mistakes.
  // Require at least 6 characters to reduce false matches.
  if (search.length >= 6) {
    const minLength = Math.max(
      1,
      search.length - allowedDistance
    );

    const maxLength = Math.min(
      company.length,
      search.length + allowedDistance
    );

    for (let length = minLength; length <= maxLength; length++) {
      for (
        let start = 0;
        start + length <= company.length;
        start++
      ) {
        const part = company.slice(start, start + length);

        if (getEditDistance(part, search) <= allowedDistance) {
          return true;
        }
      }
    }
  }

  return false;
};

/**
 * Public company name matching function.
 */
const isCompanyNameMatch = (companyName, searchValue) => {
  const company = normalizeCompanyName(companyName);
  const search = normalizeCompanyName(searchValue);

  return isNormalizedMatch(company, search);
};

/**
 * Build a MongoDB company name filter using only
 * company names accessible to the current user.
 *
 * No database records are created or modified.
 */
const buildCompanyNameSearchFilter = async ({
  model,
  searchValue,
  scope = {},
}) => {
  if (!model || typeof model.distinct !== "function") {
    throw new TypeError("A valid Mongoose model is required");
  }

  if (
    typeof searchValue !== "string" ||
    searchValue.length > MAX_SEARCH_LENGTH
  ) {
    return { $in: [] };
  }

  const normalizedSearch = normalizeCompanyName(searchValue);

  // Prevent empty or special-character-only searches
  // from matching every company.
  if (!normalizedSearch) {
    return { $in: [] };
  }

  const companyNames = await model.distinct(
    "companyName",
    scope
  );

  const matchedNames = companyNames.filter((companyName) => {
    const normalizedCompany = normalizeCompanyName(companyName);

    return isNormalizedMatch(
      normalizedCompany,
      normalizedSearch
    );
  });

  return {
    $in: matchedNames,
  };
};

module.exports = {
  normalizeCompanyName,
  getEditDistance,
  isCompanyNameMatch,
  buildCompanyNameSearchFilter,
};
