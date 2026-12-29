"use strict";

const { Account, Sync } = require("./models");

const { config } = require("./config");

const {
  normalizeEmail,
  validEmail,
  safeErrorCode,
} = require("./helpers");

const {
  gmailRequestOptions,
} = require("./gmailClientService");

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function pushEnabled() {
  return (
    config.enabled &&
    process.env.BHARAT_CONNECT_PUSH_ENABLED === "true"
  );
}

function getPushConfig() {
  const topic = String(
    process.env.BHARAT_CONNECT_PUSH_TOPIC || ""
  ).trim();

  const subscription = String(
    process.env.BHARAT_CONNECT_PUSH_SUBSCRIPTION || ""
  ).trim();

  const match = topic.match(
    /^projects\/([^/]+)\/topics\/([^/]+)$/
  );

  if (!match || !subscription) {
    throw new Error(
      "GMAIL_PUSH_CONFIGURATION_REQUIRED"
    );
  }

  if (
    subscription.includes("/") &&
    !subscription.startsWith(
      `projects/${match[1]}/subscriptions/`
    )
  ) {
    throw new Error(
      "GMAIL_PUSH_PROJECT_MISMATCH"
    );
  }

  return {
    projectId: match[1],
    topic,
    subscription,
  };
}

function validHistoryId(value) {
  return (
    typeof value === "string" &&
    /^[0-9]{1,20}$/.test(value) &&
    BigInt(value) > 0n
  );
}

function historyAhead(candidate, checkpoint) {
  if (!validHistoryId(candidate)) {
    return false;
  }

  if (!validHistoryId(checkpoint)) {
    return true;
  }

  return BigInt(candidate) > BigInt(checkpoint);
}

// MongoDB numeric comparison without Number precision loss.

function mongoHistoryNumber(field) {
  return {
    $convert: {
      input: field,
      to: "decimal",
      onError: 0,
      onNull: 0,
    },
  };
}

async function recordHistoryTarget(
  accountIds,
  historyId,
  isNotification = true
) {
  if (
    !accountIds.length ||
    !validHistoryId(historyId)
  ) {
    return;
  }

  const update = {
    pushHistoryId: {
      $cond: [
        {
          $gt: [
            mongoHistoryNumber(historyId),

            mongoHistoryNumber("$pushHistoryId"),
          ],
        },

        historyId,

        {
          $ifNull: [
            "$pushHistoryId",
            "",
          ],
        },
      ],
    },
  };

  if (isNotification) {
    update.lastPushReceivedAt = new Date();
  }

  // Atomic maximum operation.
  // Older or duplicate notifications cannot move the
  // notification history target backwards.

  await Sync.collection.updateMany(
    {
      accountId: {
        $in: accountIds,
      },
    },

    [
      {
        $set: update,
      },
    ],

    {
      writeConcern: {
        w: "majority",
      },
    }
  );
}

async function processNotification(message) {
  let payload;

  try {
    payload = JSON.parse(
      message.data.toString("utf8")
    );
  } catch {
    // Invalid payloads cannot be repaired by retrying.

    return false;
  }

  const emailAddress = normalizeEmail(
    payload?.emailAddress
  );

  const historyId = payload?.historyId;

  if (
    !validEmail(emailAddress) ||
    !validHistoryId(historyId)
  ) {
    return false;
  }

  const accounts = await Account.find({
    emailAddress,

    connectionStatus: "connected",

    businessUseApproved: true,

    syncEnabled: true,
  })
    .select("_id")
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  if (!accounts.length) {
    return false;
  }

  await recordHistoryTarget(
    accounts.map(account => account._id),
    historyId
  );

  return true;
}

async function ensureGmailWatch({
  state,
  account,
  gmail,
  updateCheckpoint,
  renewLease,
}) {
  if (!pushEnabled()) {
    return;
  }

  const now = Date.now();

  const expiresAt = new Date(
    state.watchExpiresAt || 0
  ).getTime();

  const renewAt = new Date(
    state.watchRenewAt || 0
  ).getTime();

  const retryAt = new Date(
    state.watchRetryAt || 0
  ).getTime();

  if (retryAt > now) {
    return;
  }

  if (
    state.watchEnabled &&
    expiresAt > now &&
    renewAt > now
  ) {
    return;
  }

  try {
    await renewLease(state);

    const { topic } = getPushConfig();

    const response =
      await gmail.users.watch(
        {
          userId: "me",

          requestBody: {
            topicName: topic,
          },
        },

        gmailRequestOptions
      );

    const historyId =
      response.data?.historyId;

    const expiration = Number(
      response.data?.expiration
    );

    if (
      !validHistoryId(historyId) ||
      !Number.isFinite(expiration) ||
      expiration <= Date.now()
    ) {
      throw new Error(
        "INVALID_GMAIL_WATCH_RESPONSE"
      );
    }

    await renewLease(state);

    const nextRenewal = Math.max(
      Date.now() + 60 * 1000,

      Math.min(
        Date.now() + DAY_MS,
        expiration - HOUR_MS
      )
    );

    await updateCheckpoint(
      state,
      {
        watchEnabled: true,

        watchHistoryId: historyId,

        watchExpiresAt:
          new Date(expiration),

        watchRenewAt:
          new Date(nextRenewal),

        watchRetryAt: null,

        watchErrorCode: "",
      }
    );

    // Important:
    // Never advance lastHistoryId from a watch response.
    // Record only the target that still needs processing.

    await recordHistoryTarget(
      [account._id],

      historyId,

      false
    );

    if (
      historyAhead(
        historyId,
        state.pushHistoryId
      )
    ) {
      state.pushHistoryId = historyId;
    }

  } catch (error) {
    if (
      [
        "SYNC_LEASE_LOST",
        "SYNC_ACCOUNT_DISABLED",
      ].includes(error.message)
    ) {
      throw error;
    }

    // Watch failures must not disable normal
    // Gmail History API synchronization.

    await updateCheckpoint(
      state,

      {
        watchEnabled:
          Boolean(
            state.watchEnabled &&
            expiresAt > Date.now()
          ),

        watchRetryAt:
          new Date(Date.now() + 5 * 60 * 1000),

        watchErrorCode:
          safeErrorCode(error),
      }
    );

    console.error(
      "[BHARAT CONNECT] Gmail watch registration failed:",
      safeErrorCode(error)
    );
  }
}

async function startGmailPush(onWake, onFailure) {
  if (!pushEnabled()) {
    return async () => {};
  }

  const { PubSub } =
    require("@google-cloud/pubsub");

  const {
    projectId,
    subscription: subscriptionName,
  } = getPushConfig();

  const keyFilename = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (process.env.NODE_ENV === "production") {
    if (!keyFilename || !require("node:path").isAbsolute(keyFilename)) {
      throw new Error("GOOGLE_APPLICATION_CREDENTIALS_REQUIRED");
    }
    const { type } = JSON.parse(require("node:fs").readFileSync(keyFilename, "utf8"));
    if (!["service_account", "external_account"].includes(type)) {
      throw new Error("GOOGLE_WORKLOAD_CREDENTIALS_REQUIRED");
    }
  }
  const pubsub = new PubSub({
    ...(keyFilename ? { keyFilename } : {}),
    projectId,
  });

  const subscription = pubsub.subscription(
    subscriptionName,

    {
      flowControl: {
        maxMessages: 20,
        allowExcessMessages: false,
      },
    }
  );

  const inFlight = new Set();

  let stopping = false;

  function onMessage(message) {
    if (stopping) {
      message.nack();
      return;
    }

    const task = (async () => {
      try {
        const recorded =
          await processNotification(
            message
          );

        // Acknowledge only after successful
        // durable recording in MongoDB.

        message.ack();

        if (recorded) {
          onWake?.();
        }

      } catch (error) {
        console.error(
          "[BHARAT CONNECT] Push notification processing failed:",
          safeErrorCode(error)
        );

        message.nack();
      }
    })();

    inFlight.add(task);

    task.then(
      () => inFlight.delete(task),

      () => inFlight.delete(task)
    );
  }

  function onError(error) {
    console.error(
      "[BHARAT CONNECT] Pub/Sub subscriber error:",
      error?.code ||
      error?.name ||
      "UNKNOWN_ERROR"
    );

    // The subscriber can close after a terminal stream error.
    // Let the process manager reopen it after graceful shutdown.
    if (!stopping) onFailure?.();
  }

  subscription.on(
    "error",
    onError
  );

  subscription.on(
    "message",
    onMessage
  );

  console.log(
    "[BHARAT CONNECT] Gmail push subscriber started"
  );

  return async function stopGmailPush() {
    if (stopping) return;

    stopping = true;

    subscription.removeListener(
      "message",

      onMessage
    );

    try {
      await Promise.allSettled(
        [...inFlight]
      );

      await subscription.close();

    } finally {
      await pubsub.close();
    }
  };
}

module.exports = {
  pushEnabled,
  getPushConfig,
  validHistoryId,
  historyAhead,
  mongoHistoryNumber,
  ensureGmailWatch,
  startGmailPush,
};