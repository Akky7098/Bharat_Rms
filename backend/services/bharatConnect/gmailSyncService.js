"use strict";

const crypto = require("node:crypto");

const {
  Account,
  Sync,
  Mailbox,
  User,
} = require("./models");

const { config } = require("./config");

const {
  isUserActive,
} = require("../../util/userAccountStatus");

const {
  getGmailClient,
  gmailRequestOptions,
  markReauthorizationRequired,
} = require("./gmailClientService");

const {
  parseGmailMessage,
} = require("./emailParserService");

const {
  persistEmail,
  markMessageDeleted,
} = require("./emailPersistenceService");

const {
  getInternalEmails,
} = require("./customerMatchingService");

const {
  recomputeThread,
} = require("./followUpService");

const {
  statusOf,
  isAuthorizationError,
  safeErrorCode,
  mapLimit,
} = require("./helpers");

const {
  auditBestEffort,
} = require("./auditService");

const {
  validHistoryId,
  historyAhead,
  mongoHistoryNumber,
  ensureGmailWatch,
} = require("./gmailPushService");

const WORKER_ID = crypto.randomUUID();

const RECONCILE_TOKEN = "__reconcile__";

let tickRunning = false;

/* =========================================================
   WORKER LEASE
========================================================= */

function leaseFilter(state) {
  return {
    _id: state._id,
    lockOwner: state.lockOwner,
    lockVersion: state.lockVersion,
  };
}

function activeLeaseFilter(state) {
  return {
    ...leaseFilter(state),

    lockExpiresAt: {
      $gt: new Date(),
    },
  };
}

function dueFilter(now = new Date()) {
  return {
    syncStatus: {
      $nin: [
        "paused",
        "reauthorization_required",
      ],
    },

    $and: [
      {
        $or: [
          { lockExpiresAt: null },

          {
            lockExpiresAt: {
              $lte: now,
            },
          },
        ],
      },

      {
        $or: [
          {
            nextSyncAt: {
              $lte: now,
            },
          },

          // Gmail push can trigger synchronization
          // before the scheduled polling interval.

          {
            syncStatus: {
              $nin: [
                "paused",
                "retry_wait",
                "failed",
                "reauthorization_required",
                "full_resync_required",
              ],
            },

            $or: [
              { pushRetryAt: null },

              {
                pushRetryAt: {
                  $lte: now,
                },
              },
            ],

            $expr: {
              $gt: [
                mongoHistoryNumber(
                  "$pushHistoryId"
                ),

                mongoHistoryNumber(
                  "$lastHistoryId"
                ),
              ],
            },
          },
        ],
      },
    ],
  };
}

async function acquireLease(accountId) {
  const now = new Date();

  return Sync.findOneAndUpdate(
    {
      accountId,
      ...dueFilter(now),
    },

    {
      $set: {
        lockOwner: WORKER_ID,

        lockExpiresAt:
          new Date(
            Date.now() + config.leaseMs
          ),

        lastHeartbeatAt: now,

        lastSyncStartedAt: now,
      },

      $inc: {
        lockVersion: 1,
      },
    },

    {
      returnDocument: "after",
    }
  ).lean();
}

async function renewLease(state) {
  const authorized = await Account.exists({
    _id: state.accountId,

    connectionStatus: "connected",

    businessUseApproved: true,

    syncEnabled: true,
  });

  if (!authorized) {
    throw new Error(
      "SYNC_ACCOUNT_DISABLED"
    );
  }

  const result = await Sync.updateOne(
    activeLeaseFilter(state),

    {
      $set: {
        lastHeartbeatAt: new Date(),

        lockExpiresAt:
          new Date(
            Date.now() + config.leaseMs
          ),
      },
    }
  );

  if (!result.matchedCount) {
    throw new Error(
      "SYNC_LEASE_LOST"
    );
  }
}

async function updateCheckpoint(
  state,
  update,
  increments = {}
) {
  const operation = {
    $set: update,
  };

  if (Object.keys(increments).length) {
    operation.$inc = increments;
  }

  const result = await Sync.updateOne(
    activeLeaseFilter(state),

    operation
  );

  if (!result.matchedCount) {
    throw new Error(
      "SYNC_LEASE_LOST"
    );
  }

  Object.assign(state, update);

  for (const [key, value] of
    Object.entries(increments)) {

    state[key] =
      Number(state[key] || 0) + value;
  }
}

async function releaseLease(state) {
  await Sync.updateOne(
    leaseFilter(state),

    {
      $set: {
        lockOwner: null,
        lockExpiresAt: null,
      },
    }
  );
}

/* =========================================================
   HISTORICAL IMPORT DATE
========================================================= */

function historicalStart(state) {
  const configured = String(
    process.env.BHARAT_CONNECT_IMPORT_FROM_DATE || ""
  ).trim();

  const existing = state.importFromDate
    ? new Date(state.importFromDate)
    : null;

  if (configured) {
    const start = new Date(
      `${configured}T00:00:00+05:30`
    );

    const localDate = new Date(
      start.getTime() + 330 * 60 * 1000
    );

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(configured) ||
      !Number.isFinite(start.getTime()) ||
      localDate.toISOString().slice(0, 10) !== configured ||
      start > new Date()
    ) {
      throw new Error(
        "INVALID_HISTORICAL_IMPORT_DATE"
      );
    }

    if (
      existing &&
      Number.isFinite(existing.getTime()) &&
      existing > start
    ) {
      return existing;
    }

    return start;
  }

  const start = new Date();

  start.setUTCFullYear(
    start.getUTCFullYear() - 1
  );

  if (
    existing &&
    Number.isFinite(existing.getTime()) &&
    existing < start
  ) {
    return existing;
  }

  return start;
}

function historyQuery(start) {
  return (
    `after:${
      Math.floor(start.getTime() / 1000) - 1
    }`
  );
}

/* =========================================================
   GMAIL MESSAGE DOWNLOAD
========================================================= */

function canUseMinimal(existing) {
  return Boolean(
    existing &&
    existing.messageId &&
    !existing.isDraft &&
    new Date(
      existing.lastSyncedAt || 0
    ).getTime() > 0
  );
}

async function downloadMessage(
  context,
  gmailMessageId,
  existing
) {
  const { gmail } = context;

  let data;

  let full = !canUseMinimal(existing);

  try {
    const response =
      await gmail.users.messages.get(
        {
          userId: "me",

          id: gmailMessageId,

          format: full
            ? "full"
            : "minimal",
        },

        gmailRequestOptions
      );

    data = response.data;

    // Existing messages that become drafts
    // require their current full content.

    if (
      !full &&
      (data.labelIds || []).includes(
        "DRAFT"
      )
    ) {
      const draft =
        await gmail.users.messages.get(
          {
            userId: "me",

            id: gmailMessageId,

            format: "full",
          },

          gmailRequestOptions
        );

      data = draft.data;

      full = true;
    }

  } catch (error) {
    if (statusOf(error) === 404) {
      return {
        gmailMessageId,
        existing,
        missing: true,
      };
    }

    throw error;
  }

  const parsed = full
    ? await parseGmailMessage(
        gmail,
        context.account,
        data
      )
    : null;

  return {
    gmailMessageId,
    existing,
    data,
    full,
    parsed,
  };
}

/* =========================================================
   PARALLEL DOWNLOAD, SEQUENTIAL PERSISTENCE
========================================================= */

async function prefetchMessages(
  context,
  messages
) {
  await renewLease(context.state);

  const existing = await Mailbox.find({
    accountId: context.account._id,

    gmailMessageId: {
      $in: messages.map(
        message => message.id
      ),
    },
  })
    .select(
      "_id gmailMessageId threadId " +
      "isDraft messageId lastSyncedAt"
    )
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  const byId = new Map(
    existing.map(
      row => [row.gmailMessageId, row]
    )
  );

  return mapLimit(
    messages,

    config.historicalDownloadConcurrency || 1,

    message => downloadMessage(
      context,

      message.id,

      byId.get(message.id) || null
    )
  );
}

async function persistDownloaded(
  context,
  downloaded,
  touchedThreads
) {
  const {
    state,
    account,
    internalEmails,
  } = context;

  await renewLease(state);

  const {
    gmailMessageId,
    existing,
    data,
    full,
    parsed,
    missing,
  } = downloaded;

  if (missing) {
    const threadId =
      await markMessageDeleted(
        account._id,

        gmailMessageId
      );

    if (threadId) {
      touchedThreads.add(
        String(threadId)
      );
    }

    return false;
  }

  // Reuse already-persisted message bodies.
  // Only synchronize Gmail label changes.

  if (!full && existing) {
    const labels = data.labelIds || [];

    await Mailbox.updateOne(
      {
        _id: existing._id,

        accountId: account._id,
      },

      {
        $set: {
          gmailHistoryId:
            String(data.historyId || ""),

          labelIds: labels,

          isUnread: labels.includes("UNREAD"),

          isStarred: labels.includes("STARRED"),

          isImportant: labels.includes("IMPORTANT"),

          isSpam: labels.includes("SPAM"),

          isTrash: labels.includes("TRASH"),

          isArchived:
            !labels.some(
              label => [
                "INBOX",
                "SENT",
                "DRAFT",
                "SPAM",
                "TRASH",
              ].includes(label)
            ),

          syncStatus: "active",

          lastSyncedAt: new Date(),
        },

        $unset: {
          deletedAt: 1,
        },
      }
    );

    if (existing.threadId) {
      touchedThreads.add(
        String(existing.threadId)
      );
    }

    return false;
  }

  const saved = await persistEmail({
    account,

    parsed,

    internalEmails,

    // Used by the updated persistence service,
    // if it supports a lease guard.

    guard: () => renewLease(state),
  });

  if (saved.threadId) {
    touchedThreads.add(
      String(saved.threadId)
    );
  }

  if (
    existing?.threadId &&
    String(existing.threadId) !==
      String(saved.threadId)
  ) {
    touchedThreads.add(
      String(existing.threadId)
    );
  }

  return true;
}

async function synchronizeMessage(
  context,
  gmailMessageId,
  touchedThreads
) {
  await renewLease(context.state);

  const existing =
    await Mailbox.findOne({
      accountId: context.account._id,

      gmailMessageId,
    })
      .select(
        "_id threadId isDraft " +
        "messageId lastSyncedAt"
      )
      .maxTimeMS(config.mongoTimeoutMs)
      .lean();

  const downloaded =
    await downloadMessage(
      context,

      gmailMessageId,

      existing
    );

  return persistDownloaded(
    context,

    downloaded,

    touchedThreads
  );
}

async function refreshThreads(
  state,
  touchedThreads
) {
  await mapLimit(
    [...touchedThreads],

    config.threadRecomputeConcurrency || 1,

    async threadId => {
      await renewLease(state);

      await recomputeThread(
        threadId
      );
    }
  );
}

/* =========================================================
   INITIAL HISTORICAL BASELINE

   Establish a live history checkpoint before importing
   old messages.
========================================================= */

async function currentHistoryId(state, gmail) {
  await renewLease(state);
  const { data } = await gmail.users.getProfile({ userId: "me" }, gmailRequestOptions);
  if (!validHistoryId(data?.historyId)) throw new Error("GMAIL_HISTORY_ID_MISSING");
  return data.historyId;
}

async function initializeBackfill(context) {
  const { state, gmail } = context;

  const historyId = await currentHistoryId(state, gmail);
  const start = historicalStart(state);

  await updateCheckpoint(
    state,

    {
      initialSyncStartedAt:
        new Date(),

      initialSyncCompleted: false,

      initialSyncCompletedAt: null,

      importFromDate:
        state.backfillQuery &&
        state.importFromDate
          ? state.importFromDate
          : start,

      backfillQuery:
        state.backfillQuery ||
        historyQuery(start),

      backfillStartHistoryId:
        historyId,

      lastHistoryId:
        historyId,

      backfillPageToken: state.backfillPageToken || "",

      historyPageToken: "",

      lastSyncCompletedAt: null,

      syncStatus: "backfilling",

      nextSyncAt:
        new Date(),
    }
  );
}

/* =========================================================
   EXPIRED HISTORY RECOVERY

   Capture a fresh baseline before listing the gap. Keep the
   original import and its reconciliation cursor independent.
========================================================= */

async function recoverExpiredHistory({ state, gmail }) {
  const last = state.lastSyncCompletedAt || state.lastSuccessfulSyncAt ||
    state.initialSyncCompletedAt || state.initialSyncStartedAt;
  if (!last && !state.recoveryQuery) throw new Error("MISSING_RECOVERY_DATE");
  const historyId = await currentHistoryId(state, gmail);
  await updateCheckpoint(state, {
    recoveryQuery: state.recoveryQuery ||
      historyQuery(new Date(new Date(last).getTime() - 86400000)),
    recoveryPageToken: "",
    historyPageToken: "",
    lastHistoryId: historyId,
    syncStatus: "syncing",
    nextSyncAt: new Date(),
  });
}

/* =========================================================
   LIVE HISTORY MESSAGE EXTRACTION
========================================================= */

function extractHistoryMessageIds(history) {
  const ids = new Set();

  for (const item of history || []) {
    for (const field of [
      "messages",
      "messagesAdded",
      "messagesDeleted",
      "labelsAdded",
      "labelsRemoved",
    ]) {
      for (const entry of item[field] || []) {
        const id =
          entry.message?.id ||
          entry.id;

        if (id) {
          ids.add(String(id));
        }
      }
    }
  }

  return [...ids];
}

/* =========================================================
   LIVE INCREMENTAL SYNCHRONIZATION

   Works even while initial history import is incomplete.
========================================================= */

async function runIncrementalPage(context) {
  const { state, gmail } = context;

  if (!validHistoryId(state.lastHistoryId)) {
    await recoverExpiredHistory(context);

    return false;
  }

  await renewLease(state);

  let data;

  try {
    const response =
      await gmail.users.history.list(
        {
          userId: "me",

          startHistoryId:
            state.lastHistoryId,

          maxResults:
            Math.min(
              config.syncBatchSize,
              10
            ),

          ...(state.historyPageToken
            ? {
                pageToken:
                  state.historyPageToken,
              }
            : {}),
        },

        gmailRequestOptions
      );

    data = response.data;

  } catch (error) {
    if (statusOf(error) === 404) {
      await recoverExpiredHistory(context);

      return false;
    }

    if (
      statusOf(error) === 400 &&
      state.historyPageToken
    ) {
      await updateCheckpoint(
        state,

        {
          historyPageToken: "",

          nextSyncAt:
            new Date(),
        }
      );

      return false;
    }

    throw error;
  }

  const ids =
    extractHistoryMessageIds(
      data.history
    );

  const touchedThreads = new Set();

  let imported = 0;

  for (const gmailMessageId of ids) {
    const created =
      await synchronizeMessage(
        context,

        gmailMessageId,

        touchedThreads
      );

    if (created) {
      imported++;
    }
  }

  await refreshThreads(
    state,

    touchedThreads
  );

  const hasMore = Boolean(
    data.nextPageToken
  );

  if (
    !hasMore &&
    !validHistoryId(data.historyId)
  ) {
    throw new Error(
      "GMAIL_HISTORY_ID_MISSING"
    );
  }

  if (
    !hasMore &&
    historyAhead(
      state.lastHistoryId,
      data.historyId
    )
  ) {
    throw new Error(
      "GMAIL_HISTORY_CHECKPOINT_REGRESSION"
    );
  }

  const now = new Date();

  const update = {
    historyPageToken:
      data.nextPageToken || "",

    syncStatus:
      state.initialSyncCompleted
        ? "idle"
        : "backfilling",

    consecutiveFailures: 0,

    lastErrorCode: "",

    nextSyncAt:
      new Date(
        Date.now() +
        (
          hasMore ||
          state.recoveryQuery ||
          !state.initialSyncCompleted
            ? 0
            : config.syncIntervalMs
        )
      ),
  };

  // Only advance the permanent Gmail checkpoint
  // after every history page has been processed.

  if (!hasMore) {
    update.lastHistoryId =
      data.historyId;

    update.lastSyncCompletedAt =
      now;

    update.lastSuccessfulSyncAt =
      now;

    // Short cooldown prevents a tight loop if a
    // notification arrives before history is readable.

    update.pushRetryAt =
      new Date(Date.now() + 2000);
  }

  await updateCheckpoint(
    state,

    update,

    {
      totalMessagesProcessed:
        ids.length,

      totalMessagesImported:
        imported,

      ...(ids.length
        ? { liveRevision: 1 }
        : {}),
    }
  );

  return true;
}

/* =========================================================
   CHECK FOR PENDING LIVE NOTIFICATIONS
========================================================= */

async function isLiveDue(state) {
  const latest = await Sync.findOne(
    activeLeaseFilter(state)
  )
    .select(
      "pushHistoryId pushRetryAt"
    )
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  if (!latest) {
    throw new Error(
      "SYNC_LEASE_LOST"
    );
  }

  state.pushHistoryId =
    latest.pushHistoryId || "";

  state.pushRetryAt =
    latest.pushRetryAt || null;

  if (state.historyPageToken) {
    return true;
  }

  if (!state.lastSyncCompletedAt) {
    return true;
  }

  const lastLiveSync = new Date(
    state.lastSyncCompletedAt
  ).getTime();

  if (
    Date.now() - lastLiveSync >=
    config.syncIntervalMs
  ) {
    return true;
  }

  return (
    historyAhead(
      state.pushHistoryId,

      state.lastHistoryId
    ) &&

    new Date(
      state.pushRetryAt || 0
    ).getTime() <= Date.now()
  );
}

async function serviceLiveDuringBackfill(
  context
) {
  const { state } = context;

  if (!(await isLiveDue(state))) {
    return true;
  }

  const baseline =
    state.backfillStartHistoryId;

  if (!(await runIncrementalPage(context))) return false;

  return (
    state.backfillStartHistoryId ===
      baseline &&

    state.syncStatus !==
      "full_resync_required"
  );
}

function nextHistoricalSync() {
  return new Date(
    Date.now() +
    Math.min(
      config.historicalBatchDelayMs || 30000,

      config.syncIntervalMs
    )
  );
}

/* =========================================================
   RECONCILIATION OF EXISTING EMAILS
========================================================= */

async function reconcileHistoricalPage(
  context
) {
  const { state, account } = context;

  const stale = await Mailbox.find({
    accountId: account._id,

    syncStatus: "active",

    ...(process.env.BHARAT_CONNECT_IMPORT_FROM_DATE &&
        state.importFromDate
      ? {
          internalDate: {
            $gte: state.importFromDate,
          },
        }
      : {}),

    lastSyncedAt: {
      $lt: state.initialSyncStartedAt,
    },
  })
    .select("gmailMessageId")
    .limit(config.syncBatchSize)
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  const touchedThreads = new Set();

  let processed = 0;

  for (const row of stale) {
    await synchronizeMessage(
      context,

      row.gmailMessageId,

      touchedThreads
    );

    processed++;

    if (
      processed % 5 === 0 &&
      !(await serviceLiveDuringBackfill(
        context
      ))
    ) {
      return;
    }
  }

  await refreshThreads(
    state,

    touchedThreads
  );

  const complete =
    stale.length < config.syncBatchSize;

  await updateCheckpoint(
    state,

    {
      ...(complete
        ? {
            initialSyncCompleted: true,

            initialSyncCompletedAt:
              new Date(),

            backfillPageToken: "",

            syncStatus: "idle",

            nextSyncAt:
              new Date(),
          }
        : {
            syncStatus:
              "backfilling",

            nextSyncAt:
              nextHistoricalSync(),
          }),

      consecutiveFailures: 0,

      lastErrorCode: "",
    },

    {
      totalMessagesProcessed:
        processed,

      ...(processed
        ? { liveRevision: 1 }
        : {}),
    }
  );

  // Do not overwrite lastHistoryId with the
  // original historical baseline.
}

/* =========================================================
   HISTORICAL MESSAGE IMPORT

   Continue from the existing saved Gmail page token.
========================================================= */

async function runBackfillPage(context) {
  const { state, gmail } = context;

  const recovering = Boolean(state.recoveryQuery);
  const query = recovering ? state.recoveryQuery : state.backfillQuery;
  const cursor = recovering ? "recoveryPageToken" : "backfillPageToken";
  const pageToken = state[cursor];

  if (
    !recovering && pageToken ===
    RECONCILE_TOKEN
  ) {
    return reconcileHistoricalPage(
      context
    );
  }

  await renewLease(state);

  let data;

  try {
    const response =
      await gmail.users.messages.list(
        {
          userId: "me",

          maxResults:
            config.syncBatchSize,

          includeSpamTrash: false,

          ...(query
            ? {
                q: query,
              }
            : {}),

          ...(pageToken
            ? {
                pageToken,
              }
            : {}),
        },

        gmailRequestOptions
      );

    data = response.data;

  } catch (error) {
    if (
      statusOf(error) === 400 &&
      pageToken
    ) {
      // Invalid Gmail page tokens cannot be reused.
      // Existing imported records remain intact.

      await updateCheckpoint(
        state,

        {
          [cursor]: "",

          nextSyncAt:
            nextHistoricalSync(),
        }
      );

      return;
    }

    throw error;
  }

  const messages =
    data.messages || [];

  const concurrency =
    config.historicalDownloadConcurrency || 1;

  const touchedThreads = new Set();

  let processed = 0;
  let imported = 0;

  for (
    let offset = 0;
    offset < messages.length;
    offset += concurrency
  ) {
    const chunk = messages.slice(
      offset,

      offset + concurrency
    );

    const downloaded =
      await prefetchMessages(
        context,

        chunk
      );

    for (const item of downloaded) {
      const created =
        await persistDownloaded(
          context,

          item,

          touchedThreads
        );

      processed++;

      if (created) {
        imported++;
      }
    }

    // A new Gmail message is allowed to interrupt
    // the historical import at a safe boundary.

    if (
      !recovering && !(await serviceLiveDuringBackfill(
        context
      ))
    ) {
      return;
    }
  }

  await refreshThreads(
    state,

    touchedThreads
  );

  await updateCheckpoint(
    state,

    {
      [cursor]: data.nextPageToken || (recovering ? "" : RECONCILE_TOKEN),
      ...(recovering && !data.nextPageToken ? { recoveryQuery: "" } : {}),
      syncStatus: recovering ? "syncing" : "backfilling",

      nextSyncAt:
        recovering || state.historyPageToken
          ? new Date()
          : nextHistoricalSync(),

      consecutiveFailures: 0,

      lastErrorCode: "",
    },

    {
      totalMessagesProcessed:
        processed,

      totalMessagesImported:
        imported,

      ...(processed
        ? { liveRevision: 1 }
        : {}),
    }
  );
}

/* =========================================================
   INDIVIDUAL ACCOUNT SYNCHRONIZATION
========================================================= */

async function runAccountStep(
  accountId,
  internalEmails
) {
  if (!config.enabled) {
    return;
  }

  const state =
    await acquireLease(
      accountId
    );

  if (!state) {
    return;
  }

  try {
    const account =
      await Account.findOne({
        _id: accountId,

        syncEnabled: true,

        businessUseApproved: true,

        connectionStatus:
          "connected",
      })
        .select(
          "_id userId emailAddress"
        )
        .lean();

    if (!account) {
      await updateCheckpoint(
        state,

        {
          syncStatus: "paused",
        }
      );

      return;
    }

    const owner =
      await User.findById(
        account.userId
      )
        .select("_id status")
        .maxTimeMS(
          config.mongoTimeoutMs
        )
        .lean();

    if (
      !owner ||
      !isUserActive(owner)
    ) {
      await updateCheckpoint(
        state,

        {
          syncStatus: "paused",
        }
      );

      return;
    }

    const { gmail } =
      await getGmailClient(
        accountId
      );

    const context = {
      state,
      account,
      gmail,
      internalEmails,
    };

    // Upgrade existing historical imports without
    // resetting their saved historical page cursor.

    if (
      !state.initialSyncCompleted &&
      !state.backfillStartHistoryId
    ) {
      await initializeBackfill(
        context
      );

    } else if (
      !state.initialSyncCompleted &&
      !validHistoryId(
        state.lastHistoryId
      )
    ) {
      await updateCheckpoint(
        state,

        {
          lastHistoryId:
            state.backfillStartHistoryId,

          lastSyncCompletedAt: null,
        }
      );
    }

    await ensureGmailWatch({
      state,
      account,
      gmail,
      updateCheckpoint,
      renewLease,
    });

    // Live emails take priority whenever required.

    if (
      (!state.recoveryQuery && state.initialSyncCompleted) ||
      await isLiveDue(state)
    ) {
      await runIncrementalPage(
        context
      );

    } else {
      await runBackfillPage(
        context
      );
    }

    // Account-level success must reflect real
    // incremental synchronization.

    if (
      state.lastSyncCompletedAt &&
      state.lastSuccessfulSyncAt &&
      state.syncStatus !==
        "full_resync_required"
    ) {
      await renewLease(state);

      await Account.updateOne(
        {
          _id: accountId,

          connectionStatus:
            "connected",

          businessUseApproved: true,

          syncEnabled: true,
        },

        {
          $set: {
            lastSuccessfulSyncAt:
              state.lastSuccessfulSyncAt,

            lastErrorCode: "",
          },
        }
      );
    }

  } catch (error) {
    if (
      [
        "SYNC_LEASE_LOST",
        "SYNC_ACCOUNT_DISABLED",
      ].includes(error.message)
    ) {
      return;
    }

    const reauthorization =
      isAuthorizationError(
        error
      );

    const failureCount =
      Number(
        state.consecutiveFailures || 0
      ) + 1;

    const backoff =
      Math.min(
        60 * 60 * 1000,

        15000 *
          2 ** Math.min(
            failureCount,
            8
          )
      );

    const nextSyncAt =
      new Date(
        Date.now() +
        backoff +
        Math.floor(
          Math.random() * 5000
        )
      );

    const recorded =
      await Sync.updateOne(
        activeLeaseFilter(state),

        {
          $set: {
            syncStatus:
              reauthorization
                ? "reauthorization_required"
                : "retry_wait",

            lastErrorCode:
              safeErrorCode(error),

            lastErrorAt:
              new Date(),

            nextSyncAt,
          },

          $inc: {
            consecutiveFailures: 1,

            totalMessagesFailed: 1,
          },
        }
      );

    if (!recorded.matchedCount) {
      return;
    }

    if (reauthorization) {
      await markReauthorizationRequired(
        accountId
      );
    }

    await auditBestEffort({
      accountId,

      action: "sync_failed",

      resourceType: "sync",

      resourceId: state._id,

      result: "failed",

      reasonCode:
        safeErrorCode(error),
    });

  } finally {
    await releaseLease(state);
  }
}

/* =========================================================
   MAIN WORKER TICK

   Fair scheduling across all connected Gmail accounts.
========================================================= */

async function runSyncTick() {
  if (
    !config.enabled ||
    tickRunning
  ) {
    return;
  }

  tickRunning = true;

  try {
    const due = await Sync.find(
      dueFilter()
    )
      .select("accountId")
      .sort({
        lastSyncStartedAt: 1,

        nextSyncAt: 1,
      })
      .limit(
        config.accountConcurrency
      )
      .maxTimeMS(
        config.mongoTimeoutMs
      )
      .lean();

    if (!due.length) {
      return;
    }

    const internalEmails =
      await getInternalEmails();

    await mapLimit(
      due,

      config.accountConcurrency,

      ({ accountId }) =>
        runAccountStep(
          accountId,

          internalEmails
        )
    );
    return true;

  } finally {
    tickRunning = false;
  }
}

module.exports = {
  runSyncTick,
  runAccountStep,
};