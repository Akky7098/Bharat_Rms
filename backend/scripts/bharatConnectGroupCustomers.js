"use strict";

require("dotenv").config();

const mongoose = require("mongoose");

const User = require("../model/userModel");

const {
  Customer,
  Contact,
  Account,
  CustomerLink,
  Mailbox,
} = require("../services/bharatConnect/models");

const {
  normalizeEmail,
  validEmail,
} = require("../services/bharatConnect/helpers");

const {
  verifyContact,
} = require("../services/bharatConnect/customerIdentityService");

const {
  rematchCustomerMessages,
  getInternalEmails,
} = require("../services/bharatConnect/customerMatchingService");

const EXPECTED_DB = "Bharat_Database";

const APPLY = process.argv.includes("--apply");

const TRUSTED_SOURCES = new Set([
  "enquiry",
  "sales_order",
]);

let stopping = false;

process.on("SIGINT", () => {
  stopping = true;
  console.log("\nStopping after current operation...");
});

process.on("SIGTERM", () => {
  stopping = true;
});

async function main() {

  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is missing");
  }

  if (process.env.ENABLE_BACKGROUND_JOBS !== "false") {
    throw new Error("Disable background jobs first");
  }

  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,
    autoCreate: false,
  });

  if (mongoose.connection.name !== EXPECTED_DB) {
    throw new Error("Unexpected database");
  }

  console.log("Database:", mongoose.connection.name);
  console.log("Mode:", APPLY ? "APPLY" : "PREVIEW");

  const customers = await Customer.find({
    status: "active",
  }).select("_id").lean();

  const activeCustomerIds = new Set(
    customers.map(c => String(c._id))
  );

  const contacts = await Contact.find({
    status: "active",
  }).select(
    "_id customerId emailAddress sources verificationStatus"
  ).lean();

  const internalEmails = await getInternalEmails();

  const emailOwners = new Map();

  for (const contact of contacts) {

    const email = normalizeEmail(contact.emailAddress);

    if (!validEmail(email)) continue;

    if (!emailOwners.has(email)) {
      emailOwners.set(email, new Set());
    }

    emailOwners.get(email).add(
      String(contact.customerId)
    );
  }

  const eligible = [];

  let skipped = 0;
  let alreadyVerified = 0;

  for (const contact of contacts) {

    const email = normalizeEmail(contact.emailAddress);

    if (
      !validEmail(email) ||
      internalEmails.has(email) ||
      !activeCustomerIds.has(String(contact.customerId)) ||
      emailOwners.get(email)?.size !== 1 ||
      !(contact.sources || []).some(
        source => TRUSTED_SOURCES.has(source)
      )
    ) {
      skipped++;
      continue;
    }

    if (contact.verificationStatus === "verified") {
      alreadyVerified++;
      continue;
    }

    if (contact.verificationStatus !== "unverified") {
      skipped++;
      continue;
    }

    eligible.push(contact);
  }

  const accounts = await Account.find({
    provider: "gmail",
    businessUseApproved: true,
    syncEnabled: true,
    connectionStatus: "connected",
  }).select("_id emailAddress").lean();

  console.log("\nCUSTOMER GROUPING PREVIEW");

  console.table({
    activeCustomers: customers.length,
    activeContacts: contacts.length,
    eligibleContacts: eligible.length,
    alreadyVerified,
    skippedContacts: skipped,
    authorizedAccounts: accounts.length,
  });

  if (!APPLY) {
    console.log("\nPreview completed. No records modified.");
    return;
  }

  if (
    process.env.BHARAT_CONNECT_CONFIRM_GROUPING !== "true"
  ) {
    throw new Error("Explicit grouping confirmation required");
  }

  const adminId =
    process.env.BHARAT_CONNECT_GROUPING_ADMIN_ID;

  if (!mongoose.isValidObjectId(adminId)) {
    throw new Error("Valid Super Admin ID required");
  }

const actor = await User.findOne({
  _id: adminId,
  role: "super_admin",
  $or: [
    { status: "active" },
    { status: { $exists: false } },
  ],
}).select("_id role status").lean();

  if (!actor) {
    throw new Error("Super Admin not found");
  }

  if (!accounts.length) {
    throw new Error("No authorized Gmail accounts");
  }

  console.log("\nVERIFYING ERP CONTACTS");

  let verified = 0;

  for (const contact of eligible) {

    if (stopping) break;

    await verifyContact(actor, contact._id);

    verified++;

    if (
      verified % 25 === 0 ||
      verified === eligible.length
    ) {
      console.log(
        `Verified ${verified}/${eligible.length}`
      );
    }
  }

  if (stopping) return;

  console.log("\nREMATCHING EXISTING EMAILS");

  const totals = {
    processed: 0,
    matched: 0,
    unmatched: 0,
    skipped: 0,
  };

  for (const account of accounts) {

    if (stopping) break;

    console.log("\nAccount:", account.emailAddress);

    let afterId = null;
    let batch = 0;

    while (!stopping) {

      const result = await rematchCustomerMessages(
        actor,
        {
          accountId: account._id,
          afterId,
        }
      );

      batch++;

      totals.processed += result.processed;
      totals.matched += result.matched;
      totals.unmatched += result.unmatched;
      totals.skipped += result.skipped;

      console.log(
        `Batch ${batch} | ` +
        `Processed: ${totals.processed} | ` +
        `Matched: ${totals.matched} | ` +
        `Unmatched: ${totals.unmatched} | ` +
        `Skipped: ${totals.skipped}`
      );

      if (result.completed) break;

      if (
        !result.nextAfterId ||
        String(result.nextAfterId) === String(afterId)
      ) {
        throw new Error("Rematch cursor did not advance");
      }

      afterId = result.nextAfterId;
    }
  }

  const confirmedLinks = await CustomerLink.countDocuments({
    matchStatus: "confirmed",
  });

  const suggestedLinks = await CustomerLink.countDocuments({
    matchStatus: "suggested",
  });

  const communicatedCustomers =
    await CustomerLink.distinct("customerId", {
      matchStatus: "confirmed",
    });

  const businessEmails = await Mailbox.countDocuments({
    visibility: "business",
    syncStatus: "active",
  });

  console.log("\nFINAL CUSTOMER GROUPING REPORT");

  console.table({
    newlyVerifiedContacts: verified,
    processedEmails: totals.processed,
    matchedEmails: totals.matched,
    unmatchedEmails: totals.unmatched,
    skippedEmails: totals.skipped,
    confirmedLinks,
    suggestedLinks,
    communicatedCustomers: communicatedCustomers.length,
    businessEmails,
  });

  console.log(
    stopping
      ? "\nGrouping stopped safely."
      : "\nGrouping completed."
  );
}

main()
  .catch(error => {
    console.error(
      "Customer grouping failed:",
      error.message
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });