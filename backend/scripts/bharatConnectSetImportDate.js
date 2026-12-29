"use strict";

require("dotenv").config();

const mongoose = require("mongoose");

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

const {
  Account,
  Sync,
} = require("../services/bharatConnect/models");

/* =========================================================
   MIGRATION CONFIGURATION
========================================================= */

const APPLY = process.argv.includes("--apply");

const DATE = String(
  process.env.BHARAT_CONNECT_IMPORT_FROM_DATE || ""
).trim();

const START = new Date(
  `${DATE}T00:00:00+05:30`
);

const AFTER = Math.floor(
  START.getTime() / 1000
) - 1;

const uri =
  process.env.MONGO_URI ||
  process.env.MONGODB_URI ||
  process.env.MONGO_URL ||
  process.env.MONGODB_URL ||
  process.env.DATABASE_URL;

/* =========================================================
   VALIDATE HISTORICAL IMPORT DATE
========================================================= */

function validateImportDate() {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(DATE) ||
    !Number.isFinite(START.getTime())
  ) {
    throw new Error(
      "Invalid BHARAT_CONNECT_IMPORT_FROM_DATE"
    );
  }

  const localDate = new Date(
    START.getTime() + 330 * 60 * 1000
  );

  if (
    localDate.toISOString().slice(0, 10) !== DATE
  ) {
    throw new Error(
      "Invalid historical calendar date"
    );
  }

  if (START > new Date()) {
    throw new Error(
      "Historical import date cannot be in the future"
    );
  }
}

/* =========================================================
   PRESERVE EXISTING HISTORICAL QUERY FILTERS
========================================================= */

function buildHistoricalQuery(existingQuery) {
  const query = String(
    existingQuery || ""
  ).trim();

  if (!query) {
    return `after:${AFTER}`;
  }

  /*
    Supported formats:

    after:1767205800

    after:1767205800 before:1798741800

    Existing ending-date restrictions are preserved.
  */

  const match = query.match(
    /^after:(\d+)(?:\s+before:(\d+))?$/
  );

  if (!match) {
    throw new Error(
      "Unexpected historical query format"
    );
  }

  const before = match[2];

  if (before) {
    const beforeTimestamp = Number(before);

    if (
      !Number.isSafeInteger(beforeTimestamp) ||
      beforeTimestamp <= START.getTime() / 1000
    ) {
      throw new Error(
        "Invalid historical ending date"
      );
    }

    return `after:${AFTER} before:${before}`;
  }

  return `after:${AFTER}`;
}

/* =========================================================
   MAIN MIGRATION
========================================================= */

async function main() {
  validateImportDate();

  if (!uri) {
    throw new Error(
      "MongoDB connection configuration missing"
    );
  }

  await mongoose.connect(uri, {
    dbName: "Bharat_Database",
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10000,
  });

  if (
    mongoose.connection.name !== "Bharat_Database"
  ) {
    throw new Error("Incorrect database");
  }

  console.log(
    "Database:",
    mongoose.connection.name
  );

  console.log(
    "Mode:",
    APPLY ? "APPLY" : "PREVIEW"
  );

  console.log(
    "New historical import date:",
    DATE
  );

  /* =======================================================
     FIND APPROVED CONNECTED ACCOUNTS
  ======================================================= */

  const accounts = await Account.find({
    connectionStatus: "connected",

    businessUseApproved: true,

    syncEnabled: true,
  })
    .select("_id emailAddress")
    .lean()
    .maxTimeMS(10000);

  if (!accounts.length) {
    throw new Error(
      "No eligible Gmail accounts found"
    );
  }

  const states = await Sync.find({
    accountId: {
      $in: accounts.map(account => account._id),
    },
  })
    .lean()
    .maxTimeMS(10000);

  const byAccount = new Map(
    states.map(state => [
      String(state.accountId),
      state,
    ])
  );

  const changes = [];

  const report = [];

  const allowedStatuses = [
    "idle",
    "initializing",
    "backfilling",
    "syncing",
    "retry_wait",
    "full_resync_required",
  ];

  /* =======================================================
     VALIDATE ALL ACCOUNTS BEFORE WRITING
  ======================================================= */

  for (const account of accounts) {
    const state = byAccount.get(
      String(account._id)
    );

    if (!state) {
      throw new Error(
        `Synchronization state missing for ${account.emailAddress}`
      );
    }

    const currentDate = state.importFromDate
      ? new Date(state.importFromDate)
      : null;

    const currentDateLabel =
      currentDate &&
      Number.isFinite(currentDate.getTime())

        ? new Date(
            currentDate.getTime() +
            330 * 60 * 1000
          )
            .toISOString()
            .slice(0, 10)

        : "Not set";

    let action = "UPDATE";

    let targetQuery =
      state.backfillQuery || "";

    /* =====================================================
       DO NOT RESTART COMPLETED IMPORTS

       Do not disturb restricted accounts.

       Do not automatically broaden the historical range.
    ===================================================== */

    if (state.initialSyncCompleted) {
      action = "SKIP - history completed";

    } else if (
      !allowedStatuses.includes(
        state.syncStatus
      )
    ) {
      action = "SKIP - restricted status";

    } else if (
      currentDate &&
      currentDate > START
    ) {
      action = "SKIP - existing date is newer";

    } else {
      try {
        targetQuery = buildHistoricalQuery(
          state.backfillQuery
        );
      } catch {
        throw new Error(
          `Unexpected historical query for ${account.emailAddress}. No migration applied.`
        );
      }

      if (
        currentDate &&
        currentDate.getTime() === START.getTime() &&
        state.backfillQuery === targetQuery
      ) {
        action = "ALREADY UPDATED";
      }
    }

    report.push({
      account: account.emailAddress,

      status: state.syncStatus,

      currentImportFrom: currentDateLabel,

      proposedImportFrom:
        action === "UPDATE"
          ? DATE
          : currentDateLabel,

      imported:
        state.totalMessagesImported || 0,

      proposedQuery: targetQuery,

      action,
    });

    if (action !== "UPDATE") {
      continue;
    }

    /* =====================================================
       PREVENT MIGRATION DURING ACTIVE WORKER EXECUTION
    ===================================================== */

    if (
      state.lockExpiresAt &&
      new Date(state.lockExpiresAt) > new Date()
    ) {
      throw new Error(
        `Active synchronization lease for ${account.emailAddress}. Stop the worker and try again.`
      );
    }

    changes.push({
      account,
      state,
      targetQuery,
    });
  }

  console.table(report);

  /* =======================================================
     PREVIEW MODE - NO DATABASE WRITES
  ======================================================= */

  if (!APPLY) {
    console.log(
      "\nPreview complete. No database records modified."
    );

    console.log(
      "Accounts eligible for update:",
      changes.length
    );

    return;
  }

  /* =======================================================
     APPLY HISTORICAL DATE UPDATE

     Preserve existing:

     - Messages
     - Mailboxes
     - Attachments
     - Customer mappings
     - Follow-ups
     - Import counters
     - Live Gmail history checkpoints
     - Gmail watch registration
     - Account credentials

     Only reset historical pagination when its query changes.
  ======================================================= */

  let updated = 0;

  for (const {
    account,
    state,
    targetQuery,
  } of changes) {

    const update = {
      importFromDate: START,

      backfillQuery: targetQuery,
    };

    if (
      state.backfillQuery !== targetQuery
    ) {
      update.backfillPageToken = "";
    }

    const result = await Sync.updateOne(
      {
        _id: state._id,

        initialSyncCompleted: false,

        syncStatus: state.syncStatus,

        lockVersion:
          state.lockVersion ?? null,

        backfillQuery:
          state.backfillQuery ?? null,

        backfillPageToken:
          state.backfillPageToken ?? null,

        importFromDate:
          state.importFromDate ?? null,

        $or: [
          {
            lockExpiresAt: null,
          },

          {
            lockExpiresAt: {
              $lte: new Date(),
            },
          },
        ],
      },

      {
        $set: update,

        $inc: {
          lockVersion: 1,
        },
      },

      {
        runValidators: true,
      }
    );

    if (result.modifiedCount !== 1) {
      throw new Error(
        `Synchronization state changed for ${account.emailAddress}. Rerun preview before continuing.`
      );
    }

    updated++;

    console.log(
      "Updated:",
      account.emailAddress
    );
  }

  /* =======================================================
     FINAL MIGRATION REPORT
  ======================================================= */

  console.log("\nMIGRATION COMPLETE");

  console.table({
    accountsUpdated: updated,

    historicalImportFrom: DATE,

    messagesDeleted: 0,

    liveCheckpointsReset: 0,

    accountsDisconnected: 0,
  });

  console.log(
    "All existing imported email records preserved."
  );
}

/* =========================================================
   EXECUTION
========================================================= */

main()
  .catch(error => {
    console.error(
      "Migration stopped:",
      error.message
    );

    process.exitCode = 1;
  })

  .finally(async () => {
    await mongoose.disconnect();
  });