"use strict";

/* =========================================================
   BHARAT CONNECT - COMMUNICATION CATEGORY SERVICE

   Lightweight, rule-based business email classification.

   No OpenAI requests.
   No Gmail API requests.
   No additional database storage.
========================================================= */

const CATEGORY_RULES = Object.freeze({

  enquiry:
    /\b(?:enquiry|enquiries|inquiry|inquiries|rfq|request\s+for\s+quotation|quotation\s+required|quote\s+required|material\s+requirements?|raw\s+material\s+requirements?|availability|price\s+required|price\s+request|requirement\s+of)\b/i,

  quotation:
    /\b(?:quotation|quotations|quote|quotes|offer|offers|proforma\s+invoice|pro\s+forma\s+invoice|revised\s+price|revised\s+rate|revised\s+offer|price\s+negotiation|price\s+confirmation|best\s+price|best\s+rate)\b/i,

  purchase_order:
    /\b(?:purchase\s+orders?|sales\s+orders?|po|order\s+confirmation|order\s+amendment|order\s+approval|order\s+acceptance|order\s+cancellation|work\s+order)\b/i,

  dispatch:
    /\b(?:dispatch|despatch|dispatched|shipment|shipping|delivery|delivered|transport|transporter|eway\s*bill|e[\s-]?way\s*bill|lorry\s+receipt|packing\s+list|delivery\s+challan|proof\s+of\s+delivery|vehicle\s+details)\b/i,

  payment:
    /\b(?:payment|payments|outstanding|overdue|receivables?|remittance|neft|rtgs|imps|payment\s+advice|payment\s+confirmation|payment\s+reminder|account\s+statement|ledger|credit\s+note|debit\s+note|balance\s+confirmation)\b/i,

  quality:
    /\b(?:quality|inspection|ultrasonic|ultrasound|ut\s+testing|hardness|chemical\s+composition|mechanical\s+properties|mill\s+test\s+certificate|material\s+test\s+certificate|test\s+certificate|mtc|tensile|microstructure|quality\s+report|inspection\s+report)\b/i,

  rejection:
    /\b(?:rejection|rejected|complaint|complaints|defects?|defective|non[\s-]?conformity|non[\s-]?conformance|replacement|material\s+return|return\s+of\s+material|returned\s+material|material\s+failure|quality\s+issue|quality\s+problem)\b/i,

  documents:
    /\b(?:invoice|invoices|proforma\s+invoice|purchase\s+order|test\s+certificate|mtc|certificates?|packing\s+list|delivery\s+challan|credit\s+note|debit\s+note|ledger|e[\s-]?way\s*bill)\b/i,

});

/* =========================================================
   SUPPORTED CATEGORIES
========================================================= */

const COMMUNICATION_CATEGORIES = Object.freeze([
  "all",
  "enquiry",
  "quotation",
  "purchase_order",
  "dispatch",
  "payment",
  "quality",
  "rejection",
  "documents",
  "other",
]);

const CATEGORY_LABELS = Object.freeze({
  all: "All",
  enquiry: "Enquiry",
  quotation: "Quotation",
  purchase_order: "Purchase Order",
  dispatch: "Dispatch",
  payment: "Payment",
  quality: "Quality",
  rejection: "Rejection",
  documents: "Documents",
  other: "Other",
});

/* =========================================================
   COMBINED CLASSIFICATION PATTERN

   Used for identifying messages that do not match
   any recognized business category.
========================================================= */

const COMBINED_PATTERN = Object.values(CATEGORY_RULES)
  .map(rule => `(?:${rule.source})`)
  .join("|");

/* =========================================================
   NORMALIZE AND VALIDATE CATEGORY
========================================================= */

function normalizeCommunicationCategory(value) {
  if (value == null || value === "") {
    return "all";
  }

  if (typeof value !== "string") {
    return null;
  }

  const category = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  return COMMUNICATION_CATEGORIES.includes(category)
    ? category
    : null;
}

/* =========================================================
   SAFE MESSAGE TEXT
========================================================= */

function getMessageFields(message = {}) {
  return [
    typeof message?.subject === "string"
      ? message.subject
      : "",

    typeof message?.snippet === "string"
      ? message.snippet
      : "",
  ];
}

/* =========================================================
   CLASSIFY AN EMAIL

   An email may belong to several categories.

   Example:
   "Rejection of 4140 material after ultrasonic testing"

   Categories:
   rejection, quality
========================================================= */

function classifyCommunication(message = {}) {
  const fields = getMessageFields(message);

  const categories = Object.entries(CATEGORY_RULES)
    .filter(([, rule]) =>
      fields.some(field => rule.test(field))
    )
    .map(([category]) => category);

  return categories.length
    ? categories
    : ["other"];
}

/* =========================================================
   CATEGORY METADATA

   Suitable for frontend labels and filter chips.
========================================================= */

function getCommunicationCategoryMetadata(message = {}) {
  return classifyCommunication(message).map(category => ({
    id: category,

    label:
      CATEGORY_LABELS[category] || category,
  }));
}

/* =========================================================
   BUILD MONGODB TIMELINE CATEGORY FILTER

   Must be applied before the pagination limit.

   searchMessage is the existing authorized message
   lookup inside conversationService.
========================================================= */

function buildTimelineCategoryMatch(value) {
  const category =
    normalizeCommunicationCategory(value);

  if (!category) {
    throw new Error(
      "INVALID_COMMUNICATION_CATEGORY"
    );
  }

  if (category === "all") {
    return null;
  }

  const pattern =
    category === "other"
      ? COMBINED_PATTERN
      : CATEGORY_RULES[category].source;

  const conditions = [
    {
      "searchMessage.subject": {
        $regex: pattern,
        $options: "i",
      },
    },

    {
      "searchMessage.snippet": {
        $regex: pattern,
        $options: "i",
      },
    },
  ];

  if (category === "other") {
    return {
      $nor: conditions,
    };
  }

  return {
    $or: conditions,
  };
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  COMMUNICATION_CATEGORIES,

  CATEGORY_LABELS,

  normalizeCommunicationCategory,

  classifyCommunication,

  getCommunicationCategoryMetadata,

  buildTimelineCategoryMatch,
};