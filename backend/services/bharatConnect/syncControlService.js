"use strict";

const {
  Account,
  Sync,
} = require("./models");

const {
  serviceError,
  objectId,
} = require("./helpers");

const {
  auditBestEffort,
} = require("./auditService");

const {
  config,
} = require("./config");

const progressFields = [
  "accountId",
  "syncStatus",
  "importFromDate",
  "initialSyncStartedAt",
  "initialSyncCompleted",
  "initialSyncCompletedAt",
  "totalMessagesProcessed",
  "totalMessagesImported",
  "totalMessagesFailed",
  "lastSuccessfulSyncAt",
  "lastSyncCompletedAt",
  "lastSyncStartedAt",
  "lastErrorCode",
  "lastErrorAt",
  "nextSyncAt",
  "consecutiveFailures",
  "watchEnabled",
  "watchExpiresAt",
  "watchRenewAt",
  "watchErrorCode",
  "lastPushReceivedAt",
  "liveRevision",
].join(" ");

function healthFor(
  account,
  state,
  now = Date.now()
) {
  if (!account.businessUseApproved) {
    return "approval_required";
  }

  if (
    account.connectionStatus ===
      "reauthorization_required" ||

    state?.syncStatus ===
      "reauthorization_required"
  ) {
    return "reauthorization_required";
  }

  if (
    account.connectionStatus !==
    "connected"
  ) {
    return "disconnected";
  }

  if (
    !account.syncEnabled ||
    state?.syncStatus === "paused"
  ) {
    return "paused";
  }

  if (!state) {
    return "not_initialized";
  }

  if (
    state.syncStatus ===
    "full_resync_required"
  ) {
    return "recovering";
  }

  if (
    state.syncStatus === "retry_wait" ||
    state.syncStatus === "failed" ||
    state.lastErrorCode
  ) {
    return "retrying";
  }

  const liveAt = new Date(
    state.lastSyncCompletedAt || 0
  ).getTime();

  if (!liveAt) {
    return "waiting_for_live_sync";
  }

  const staleLimit =
    Math.max(
      5 * 60 * 1000,

      config.syncIntervalMs * 3
    );

  if (now - liveAt > staleLimit) {
    return "stale";
  }

  return state.initialSyncCompleted
    ? "healthy"
    : "importing_history";
}

function getPushStatus(
  account,
  state
) {
  if (
    !account.businessUseApproved ||

    !account.syncEnabled ||

    account.connectionStatus !==
      "connected" ||

    state?.syncStatus === "paused"
  ) {
    return "disabled";
  }

  if (
    process.env.BHARAT_CONNECT_PUSH_ENABLED !==
    "true"
  ) {
    return "polling_only";
  }

  if (!state) {
    return "not_initialized";
  }

  const watchExpiresAt =
    new Date(
      state.watchExpiresAt || 0
    ).getTime();

  if (
    state.watchEnabled &&
    watchExpiresAt > Date.now()
  ) {
    return "watch_registered";
  }

  if (state.watchErrorCode) {
    return "watch_retrying";
  }

  if (
    state.watchEnabled &&
    watchExpiresAt <= Date.now()
  ) {
    return "watch_expired";
  }

  return "watch_pending";
}

async function progressFor(accounts) {
  const states = await Sync.find({
    accountId: {
      $in: accounts.map(
        account => account._id
      ),
    },
  })
    .select(progressFields)
    .maxTimeMS(
      config.mongoTimeoutMs
    )
    .lean();

  const byAccount = new Map(
    states.map(
      state => [
        String(state.accountId),
        state,
      ]
    )
  );

  return accounts.map(account => {
    const state =
      byAccount.get(
        String(account._id)
      ) || null;

    return {
      ...account,

      sync: state,

      syncHealth:
        healthFor(
          account,

          state
        ),

      pushStatus:
        getPushStatus(
          account,

          state
        ),
    };
  });
}

async function setPaused(
  actor,
  accountId,
  paused
) {
  if (
    !actor?._id ||

    ![
      "user",
      "admin",
      "super_admin",
    ].includes(actor.role)
  ) {
    throw serviceError(
      403,

      "SYNC_ACCESS_DENIED",

      "Account access denied."
    );
  }

  if (
    typeof paused !== "boolean"
  ) {
    throw serviceError(
      400,

      "INVALID_SYNC_STATE",

      "Invalid pause state."
    );
  }

  const id =
    objectId(accountId);

  const filter = {
    _id: id,

    businessUseApproved: true,

    connectionStatus:
      "connected",

    syncEnabled: true,
  };

  if (
    actor.role !==
    "super_admin"
  ) {
    filter.userId =
      actor._id;
  }

  const account =
    await Account.findOne(
      filter
    )
      .select("_id")
      .lean();

  if (!account) {
    throw serviceError(
      403,

      "SYNC_ACCESS_DENIED",

      "This account cannot be synchronized."
    );
  }

  const state =
    await Sync.findOneAndUpdate(
      {
        accountId: id,
      },

      {
        $set: {
          syncStatus:
            paused
              ? "paused"
              : "idle",

          nextSyncAt:
            new Date(),
        },

        // Prevent an older active worker from
        // committing another checkpoint.

        $inc: {
          lockVersion: 1,
        },
      },

      {
        returnDocument: "after",
      }
    )
      .select(progressFields)
      .lean();

  if (!state) {
    throw serviceError(
      409,

      "SYNC_NOT_INITIALIZED",

      "Reconnect or approve this account first."
    );
  }

  await auditBestEffort({
    actor,

    accountId: id,

    action:
      paused
        ? "account_disabled"
        : "sync_started",

    resourceType: "sync",

    resourceId: state._id,

    reasonCode:
      paused
        ? "MANUAL_SYNC_PAUSE"
        : "MANUAL_SYNC_RESUME",
  });

  return state;
}

module.exports = {
  progressFor,
  setPaused,
  healthFor,
  getPushStatus,
};