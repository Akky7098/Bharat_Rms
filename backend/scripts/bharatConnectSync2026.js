"use strict";

require("dotenv").config();

const mongoose = require("mongoose");

/* =========================================================
   BHARAT CONNECT - 2026 HISTORICAL EMAIL SYNCHRONIZATION

   - One authorized Gmail account.
   - 50 messages per batch.
   - 30-second interval between successful batches.
   - Preserves existing emails.
   - Resumes from saved checkpoints.
   - Does not send emails.
   - Does not start RMS background jobs.
   - Stops after historical synchronization completes.
========================================================= */

const YEAR_START = new Date(
  "2026-01-01T00:00:00+05:30"
);

const YEAR_END = new Date(
  "2027-01-01T00:00:00+05:30"
);

const BACKFILL_QUERY =
  `after:${Math.floor(YEAR_START.getTime() / 1000)} ` +
  `before:${Math.floor(YEAR_END.getTime() / 1000)}`;

let stopRequested = false;

process.on("SIGINT", () => {
  stopRequested = true;

  console.log(
    "\nStop requested. Finishing current batch safely..."
  );
});

process.on("SIGTERM", () => {
  stopRequested = true;
});

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(timestamp) {
  while (
    !stopRequested &&
    Date.now() < timestamp
  ) {
    await sleep(
      Math.min(1000, timestamp - Date.now())
    );
  }
}

async function main() {

  /* =======================================================
     SAFETY CONFIGURATION
  ======================================================= */

  if (
    process.env.BHARAT_CONNECT_ENABLED !== "true" ||
    process.env.ENABLE_BACKGROUND_JOBS !== "false" ||
    process.env.BHARAT_CONNECT_SEND_ENABLED !== "false"
  ) {
    throw new Error("UNSAFE_SYNC_CONFIGURATION");
  }

  if (
    process.env.BHARAT_CONNECT_CONFIRM_2026_IMPORT !==
    "true"
  ) {
    throw new Error("IMPORT_CONFIRMATION_REQUIRED");
  }

  const expectedDb = String(
    process.env.BHARAT_CONNECT_TEST_DB_NAME || ""
  ).trim();

  const email = String(
    process.env.BHARAT_CONNECT_TEST_EMAIL || ""
  ).trim().toLowerCase();

  if (!expectedDb || !email) {
    throw new Error("DATABASE_AND_EMAIL_REQUIRED");
  }

  const {
    config,
  } = require("../services/bharatConnect/config");

  if (
    config.syncBatchSize !== 50 ||
    config.accountConcurrency !== 1 ||
    config.syncIntervalMs < 30000
  ) {
    throw new Error("INVALID_ANNUAL_SYNC_LIMITS");
  }

  /* =======================================================
     CONNECT DATABASE
  ======================================================= */

  if (!process.env.MONGO_URI) {
    throw new Error("DATABASE_URI_REQUIRED");
  }

  await mongoose.connect(process.env.MONGO_URI);

  if (
    mongoose.connection.readyState !== 1 ||
    mongoose.connection.name !== expectedDb
  ) {
    throw new Error("UNEXPECTED_DATABASE");
  }

  console.log(
    "[BHARAT CONNECT] Database:",
    mongoose.connection.name
  );

  /* =======================================================
     LOAD EXISTING SERVICES
  ======================================================= */

  const {
    Account,
    Sync,
  } = require("../services/bharatConnect/models");

  const {
    getInternalEmails,
  } = require(
    "../services/bharatConnect/customerMatchingService"
  );

  const {
    runAccountStep,
  } = require(
    "../services/bharatConnect/gmailSyncService"
  );

  /* =======================================================
     VERIFY APPROVED ACCOUNT
  ======================================================= */

  const accountFilter = {
    emailAddress: email,

    connectionStatus: "connected",

    businessUseApproved: true,

    syncEnabled: true,

    sendEnabled: false,
  };

  const account = await Account.findOne(accountFilter)
    .select("_id emailAddress")
    .lean()
    .maxTimeMS(config.mongoTimeoutMs);

  if (!account) {
    throw new Error(
      "APPROVED_READ_ONLY_ACCOUNT_NOT_FOUND"
    );
  }

  console.log(
    "[BHARAT CONNECT] Account:",
    account.emailAddress
  );

  /* =======================================================
     READ SYNCHRONIZATION STATE
  ======================================================= */

  const readState = () =>
    Sync.findOne({
      accountId: account._id,
    })
      .lean()
      .maxTimeMS(config.mongoTimeoutMs);

  let state = await readState();

  if (!state) {
    throw new Error("SYNC_STATE_NOT_FOUND");
  }

  if (
    ["paused", "reauthorization_required"]
      .includes(state.syncStatus)
  ) {
    throw new Error("ACCOUNT_SYNC_NOT_AVAILABLE");
  }

  if (
    state.lockExpiresAt &&
    new Date(state.lockExpiresAt).getTime() > Date.now()
  ) {
    throw new Error("ANOTHER_SYNC_WORKER_IS_ACTIVE");
  }

  /* =======================================================
     INITIALIZE 2026 BACKFILL ONLY ONCE

     Changing the Gmail query requires restarting pagination.

     Existing email documents and counters are preserved.
  ======================================================= */

  if (state.backfillQuery !== BACKFILL_QUERY) {

    if (state.syncStatus === "retry_wait") {
      throw new Error("EXISTING_SYNC_RETRY_PENDING");
    }

    const now = new Date();

    const result = await Sync.updateOne(
      {
        _id: state._id,

        lockVersion: state.lockVersion,

        backfillQuery: state.backfillQuery || "",

        syncStatus: state.syncStatus,

        $or: [
          { lockExpiresAt: null },

          { lockExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          importFromDate: YEAR_START,

          backfillQuery: BACKFILL_QUERY,

          backfillPageToken: "",

          backfillStartHistoryId: "",

          historyPageToken: "",

          lastHistoryId: "",

          initialSyncCompleted: false,

          initialSyncCompletedAt: null,

          initialSyncStartedAt: null,

          syncStatus: "backfilling",

          nextSyncAt: now,

          consecutiveFailures: 0,

          lastErrorCode: "",
        },

        $inc: {
          lockVersion: 1,
        },
      },
      {
        runValidators: true,
      }
    );

    if (!result.matchedCount) {
      throw new Error("SYNC_CHECKPOINT_CHANGED");
    }

    console.log(
      "[BHARAT CONNECT] 2026 historical import initialized."
    );

  } else {

    console.log(
      "[BHARAT CONNECT] Resuming existing 2026 checkpoint."
    );
  }

  state = await readState();

  if (!state) {
    throw new Error("SYNC_STATE_NOT_FOUND");
  }

  const initialProcessed = Number(
    state.totalMessagesProcessed || 0
  );

  const initialImported = Number(
    state.totalMessagesImported || 0
  );

  const startedAt = Date.now();

  let batchNumber = 0;

  const internalEmails = await getInternalEmails();

  console.log(
    "[BHARAT CONNECT] Search:",
    BACKFILL_QUERY
  );

  console.log(
    "[BHARAT CONNECT] Batch size:",
    config.syncBatchSize
  );

  console.log(
    "[BHARAT CONNECT] Interval:",
    config.syncIntervalMs / 1000,
    "seconds"
  );

  /* =======================================================
     CONTINUOUS CONTROLLED HISTORICAL SYNCHRONIZATION
  ======================================================= */

  while (!stopRequested) {

    state = await readState();

    if (!state) {
      throw new Error("SYNC_STATE_NOT_FOUND");
    }

    if (state.backfillQuery !== BACKFILL_QUERY) {
      throw new Error("BACKFILL_QUERY_CHANGED");
    }

    if (state.initialSyncCompleted) {

      console.log(
        "\n[BHARAT CONNECT] 2026 HISTORICAL IMPORT COMPLETE"
      );

      console.log({
        processedThisSession:
          Number(state.totalMessagesProcessed || 0) -
          initialProcessed,

        importedThisSession:
          Number(state.totalMessagesImported || 0) -
          initialImported,

        totalProcessed:
          state.totalMessagesProcessed || 0,

        totalImported:
          state.totalMessagesImported || 0,

        totalFailures:
          state.totalMessagesFailed || 0,

        elapsedMinutes:
          ((Date.now() - startedAt) / 60000).toFixed(2),
      });

      break;
    }

    if (
      ["paused", "reauthorization_required"]
        .includes(state.syncStatus)
    ) {
      throw new Error("ACCOUNT_SYNC_NOT_AVAILABLE");
    }

    if (
      Number(state.consecutiveFailures || 0) >= 5
    ) {
      throw new Error("SYNC_RETRY_LIMIT_REACHED");
    }

    if (!state.nextSyncAt) {
      throw new Error("SYNC_SCHEDULE_MISSING");
    }

    const nextSyncAt =
      new Date(state.nextSyncAt).getTime();

    if (!Number.isFinite(nextSyncAt)) {
      throw new Error("INVALID_SYNC_SCHEDULE");
    }

    const waitMs = nextSyncAt - Date.now();

    if (waitMs > 0) {

      console.log(
        `[WAIT] ${Math.ceil(waitMs / 1000)} seconds`
      );

      await waitUntil(nextSyncAt);

      continue;
    }

    /* Respect another worker's lease. */

    if (
      state.lockExpiresAt &&
      new Date(state.lockExpiresAt).getTime() > Date.now()
    ) {
      console.log("[WAIT] Another worker holds the lease.");

      await sleep(5000);

      continue;
    }

    /* Recheck account approval before every batch. */

    const authorized = await Account.exists({
      _id: account._id,

      ...accountFilter,
    });

    if (!authorized) {
      throw new Error("ACCOUNT_AUTHORIZATION_CHANGED");
    }

    if (stopRequested) break;

    const beforeProcessed = Number(
      state.totalMessagesProcessed || 0
    );

    const beforeImported = Number(
      state.totalMessagesImported || 0
    );

    /* Reuse the existing synchronization engine. */

    await runAccountStep(
      account._id,
      internalEmails
    );

    const after = await readState();

    if (!after) {
      throw new Error("SYNC_STATE_NOT_FOUND_AFTER_BATCH");
    }

    batchNumber++;

    console.log(
      `[BATCH ${batchNumber}]`,
      {
        status: after.syncStatus,

        processed:
          Number(after.totalMessagesProcessed || 0) -
          beforeProcessed,

        imported:
          Number(after.totalMessagesImported || 0) -
          beforeImported,

        totalProcessed:
          after.totalMessagesProcessed || 0,

        totalImported:
          after.totalMessagesImported || 0,

        failures:
          after.totalMessagesFailed || 0,

        lastError:
          after.lastErrorCode || "",

        completed:
          after.initialSyncCompleted,
      }
    );

    /* Avoid tight loops if the worker could not acquire a lease. */

    await sleep(1000);
  }

  if (stopRequested) {

    console.log(
      "[BHARAT CONNECT] Stopped. Saved checkpoint retained."
    );
  }
}

/* =========================================================
   EXECUTION AND CLEANUP
========================================================= */

main()
  .catch((error) => {

    const message = String(error?.message || "");

    const safeError =
      /^[A-Z_]+$/.test(message)
        ? message
        : error?.name || "SYNC_ERROR";

    console.error(
      "[BHARAT CONNECT] Import stopped:",
      safeError
    );

    process.exitCode = 1;
  })
  .finally(async () => {

    await mongoose.disconnect();

    console.log(
      "[BHARAT CONNECT] Database disconnected."
    );
  });