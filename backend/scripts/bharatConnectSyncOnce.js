"use strict";

require("dotenv").config();

const mongoose = require("mongoose");

/* =========================================================
   BHARAT CONNECT - SINGLE SYNCHRONIZATION TEST

   IMPORTANT:

   - Run only against an authorized development database.
   - Does not import server.js.
   - Does not start general RMS background jobs.
   - Does not execute the email outbox.
   - Does not send emails.
   - Processes one approved Gmail account.
   - Processes one initial historical synchronization page.
========================================================= */

async function main() {

  /* =======================================================
     VALIDATE SAFE TEST CONFIGURATION
  ======================================================= */

  if (
    process.env.BHARAT_CONNECT_ENABLED !== "true" ||
    process.env.ENABLE_BACKGROUND_JOBS !== "false" ||
    process.env.BHARAT_CONNECT_SEND_ENABLED !== "false"
  ) {

    throw new Error(
      "UNSAFE_TEST_CONFIGURATION"
    );

  }

  /* =======================================================
     EXPECTED DEVELOPMENT DATABASE
  ======================================================= */

  const expectedDb = String(
    process.env.BHARAT_CONNECT_TEST_DB_NAME || ""
  ).trim();

  /* =======================================================
     TARGET AUTHORIZED GMAIL ACCOUNT
  ======================================================= */

  const email = String(
    process.env.BHARAT_CONNECT_TEST_EMAIL || ""
  )
    .trim()
    .toLowerCase();

  if (
    !expectedDb ||
    !email
  ) {

    throw new Error(
      "TEST_DATABASE_AND_EMAIL_REQUIRED"
    );

  }

  /* =======================================================
     LOAD BHARAT CONNECT CONFIGURATION
  ======================================================= */

  const {
    config,
  } = require(
    "../services/bharatConnect/config"
  );

  /* =======================================================
     VERIFY CONSERVATIVE SYNCHRONIZATION LIMITS

     Five historical messages per page.
     One account at a time.
     Minimum two-minute synchronization interval.
  ======================================================= */

  if (
    config.syncBatchSize !== 5 ||
    config.accountConcurrency !== 1 ||
    config.syncIntervalMs < 120000
  ) {

    throw new Error(
      "TEST_LIMITS_REQUIRED"
    );

  }

  /* =======================================================
     CONNECT USING EXISTING RMS DATABASE CONNECTION

     No changes to the existing db.js file.
  ======================================================= */

  const connectDB = require(
    "../db"
  );

  await connectDB();

  /* =======================================================
     VERIFY CONNECTED DATABASE

     Database name is an additional safety check.

     The configured MongoDB server must independently
     be verified as the authorized development server.
  ======================================================= */

  if (
    mongoose.connection.readyState !== 1 ||
    mongoose.connection.name !== expectedDb
  ) {

    throw new Error(
      "UNEXPECTED_DATABASE"
    );

  }

  /* =======================================================
     LOAD MODELS
  ======================================================= */

  const {
    Account,
    Sync,
  } = require(
    "../services/bharatConnect/models"
  );

  /* =======================================================
     LOAD CUSTOMER MATCHING SERVICE
  ======================================================= */

  const {
    getInternalEmails,
  } = require(
    "../services/bharatConnect/customerMatchingService"
  );

  /* =======================================================
     LOAD SINGLE ACCOUNT SYNC FUNCTION
  ======================================================= */

  const {
    runAccountStep,
  } = require(
    "../services/bharatConnect/gmailSyncService"
  );

  /* =======================================================
     FIND ONE APPROVED GMAIL ACCOUNT

     Never synchronize an unapproved account.

     Sending must be disabled for this test.
  ======================================================= */

  const account = await Account.findOne({
    emailAddress: email,

    connectionStatus: "connected",

    businessUseApproved: true,

    syncEnabled: true,

    sendEnabled: false,
  })
    .select("_id")
    .lean()
    .maxTimeMS(
      config.mongoTimeoutMs
    );

  if (!account) {

    throw new Error(
      "APPROVED_READ_ONLY_TEST_ACCOUNT_NOT_FOUND"
    );

  }

  /* =======================================================
     SAFE SYNCHRONIZATION STATUS FIELDS
  ======================================================= */

  const projection =
    "syncStatus initialSyncCompleted nextSyncAt " +
    "totalMessagesProcessed totalMessagesImported " +
    "totalMessagesFailed lastErrorCode";

  /* =======================================================
     GET EXISTING SYNCHRONIZATION CHECKPOINT
  ======================================================= */

  const before = await Sync.findOne({
    accountId: account._id,
  })
    .select(projection)
    .lean()
    .maxTimeMS(
      config.mongoTimeoutMs
    );

  if (!before) {

    throw new Error(
      "SYNC_STATE_NOT_FOUND"
    );

  }

  /* =======================================================
     INITIAL IMPORT TEST ONLY

     Do not run an incremental history page from this
     initial synchronization test script.
  ======================================================= */

  if (before.initialSyncCompleted) {

    throw new Error(
      "INITIAL_IMPORT_ALREADY_COMPLETE"
    );

  }

  /* =======================================================
     RESPECT SYNCHRONIZATION CHECKPOINT AND BACKOFF

     Do not force a synchronization when the account
     is paused, requires authorization or is not yet due.
  ======================================================= */

  if (
    [
      "paused",
      "reauthorization_required",
    ].includes(before.syncStatus) ||

    !before.nextSyncAt ||

    new Date(
      before.nextSyncAt
    ).getTime() > Date.now()
  ) {

    console.log(
      "Synchronization is not currently due:",

      {
        syncStatus:
          before.syncStatus,

        nextSyncAt:
          before.nextSyncAt,

        lastErrorCode:
          before.lastErrorCode,
      }
    );

    return;

  }

  /* =======================================================
     LOAD INTERNAL COMPANY EMAILS

     Used by existing customer matching logic.
  ======================================================= */

  const internalEmails =
    await getInternalEmails();

  /* =======================================================
     EXECUTE EXACTLY ONE ACCOUNT SYNCHRONIZATION STEP
  ======================================================= */

  await runAccountStep(
    account._id,

    internalEmails
  );

  /* =======================================================
     GET UPDATED SYNCHRONIZATION CHECKPOINT
  ======================================================= */

  const after = await Sync.findOne({
    accountId: account._id,
  })
    .select(projection)
    .lean()
    .maxTimeMS(
      config.mongoTimeoutMs
    );

  if (!after) {

    throw new Error(
      "SYNC_STATE_NOT_FOUND_AFTER_TEST"
    );

  }

  /* =======================================================
     PRINT SAFE SYNCHRONIZATION STATISTICS

     No email subjects, email bodies, authorization tokens
     or database connection credentials are printed.
  ======================================================= */

  console.log(
    "[BHARAT CONNECT] Single-page test finished:",

    {
      syncStatus:
        after.syncStatus,

      initialSyncCompleted:
        after.initialSyncCompleted,

      processedThisRun:

        Number(
          after.totalMessagesProcessed || 0
        ) -

        Number(
          before.totalMessagesProcessed || 0
        ),

      importedThisRun:

        Number(
          after.totalMessagesImported || 0
        ) -

        Number(
          before.totalMessagesImported || 0
        ),

      totalMessagesFailed:
        after.totalMessagesFailed || 0,

      lastErrorCode:
        after.lastErrorCode || "",

      nextSyncAt:
        after.nextSyncAt,
    }
  );
}

/* =========================================================
   EXECUTE SINGLE SYNCHRONIZATION TEST
========================================================= */

main()

  .catch((error) => {

    /*
     * Log only safe error identifiers.
     */

    const detail =
      /^[A-Z_]+$/.test(
        String(
          error?.message || ""
        )
      )

        ? error.message

        : error?.code ||
          error?.name ||
          "ERROR";

    console.error(
      "[BHARAT CONNECT] Test failed:",

      detail
    );

    process.exitCode = 1;

  })

  .finally(async () => {

    /* =====================================================
       CLOSE MONGODB CONNECTION

       This script must not remain running as a
       continuous background process.
    ===================================================== */

    await mongoose.disconnect();

  });