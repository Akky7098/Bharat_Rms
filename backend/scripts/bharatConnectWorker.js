"use strict";

require("dotenv").config();

const mongoose = require("mongoose");

let stopping = false;
let heartbeat;
let locks;
const owner = require("node:crypto").randomUUID();
const lock = { _id: "gmail", owner };

async function acquireWorker() {
  locks = mongoose.connection.db.collection("bharatconnectworkerlocks");
  const expiry = () => new Date(Date.now() + 90000);
  try {
    await locks.updateOne(
      { _id: lock._id, expiresAt: { $lte: new Date() } },
      { $set: { owner, expiresAt: expiry() } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code === 11000) throw new Error("WORKER_ALREADY_RUNNING");
    throw error;
  }
  async function renew() {
    try {
      const result = await locks.updateOne(
        { ...lock, expiresAt: { $gt: new Date() } },
        { $set: { expiresAt: expiry() } }
      );
      if (!result.matchedCount) throw new Error("WORKER_LEASE_LOST");
      if (!stopping) heartbeat = setTimeout(renew, 30000);
    } catch {
      process.exitCode = 1;
      stop();
    }
  }
  heartbeat = setTimeout(renew, 30000);
}

let wakeVersion = 0;

let waiting = null;

let stopPush = async () => {};

function wakeWorker() {
  wakeVersion++;

  waiting?.();
}

function waitForWork(ms) {
  return new Promise(resolve => {
    if (stopping) {
      resolve();
      return;
    }

    let finished = false;

    let timer;

    const finish = () => {
      if (finished) return;

      finished = true;

      clearTimeout(timer);

      if (waiting === finish) {
        waiting = null;
      }

      resolve();
    };

    waiting = finish;

    timer = setTimeout(
      finish,

      ms
    );
  });
}

function stop() {
  if (stopping) return;

  stopping = true;

  wakeWorker();

  console.log(
    "[BHARAT CONNECT] Graceful shutdown requested"
  );
}

process.once("SIGINT", stop);

process.once("SIGTERM", stop);

async function main() {
  /* =====================================================
     SAFETY CHECKS

     This dedicated worker does not start server.js,
     email sending or unrelated ERP background jobs.
  ===================================================== */

  if (
    process.env.BHARAT_CONNECT_ENABLED !== "true" ||

    process.env.BHARAT_CONNECT_WORKER_ENABLED !== "true" ||

    process.env.BHARAT_CONNECT_CONFIRM_WORKER !== "true" ||

    process.env.BHARAT_CONNECT_SEND_ENABLED !== "false" ||

    process.env.ENABLE_BACKGROUND_JOBS !== "false"
  ) {
    throw new Error(
      "UNSAFE_OR_UNCONFIRMED_WORKER_CONFIGURATION"
    );
  }

  const expectedDb = String(
    process.env.BHARAT_CONNECT_DB_NAME ||
    (process.env.NODE_ENV !== "production" && process.env.BHARAT_CONNECT_TEST_DB_NAME) || ""
  ).trim();

  if (
    !expectedDb ||
    !process.env.MONGO_URI
  ) {
    throw new Error(
      "DATABASE_CONFIGURATION_REQUIRED"
    );
  }

  const {
    config,
  } = require(
    "../services/bharatConnect/config"
  );

  const {
    runSyncTick,
  } = require(
    "../services/bharatConnect/gmailSyncService"
  );

  const {
    pushEnabled,
    getPushConfig,
    startGmailPush,
  } = require(
    "../services/bharatConnect/gmailPushService"
  );

  if (pushEnabled()) {
    getPushConfig();
  }

  const pollMs = config.workerPollMs;
  if (process.env.NODE_ENV === "production") {
    if (!pushEnabled()) throw new Error("GMAIL_PUSH_REQUIRED");
    require("../services/bharatConnect/config").getGoogleConfig();
    if (Buffer.from(process.env.BHARAT_CONNECT_ENCRYPTION_KEY_V1 || "", "base64").length !== 32) {
      throw new Error("INVALID_ENCRYPTION_KEY");
    }
  }

  await mongoose.connect(
    process.env.MONGO_URI,

    {
      autoIndex: false,

      autoCreate: false,
    }
  );

  if (
    mongoose.connection.name !==
    expectedDb
  ) {
    throw new Error(
      "UNEXPECTED_DATABASE"
    );
  }

  console.log(
    "[BHARAT CONNECT] Database connected:",
    mongoose.connection.name
  );

  if (stopping) return;

  await acquireWorker();
  stopPush =
    await startGmailPush(
      wakeWorker,
      () => {
        process.exitCode = 1;
        stop();
      }
    );

  console.log(
    "[BHARAT CONNECT] Synchronization worker started"
  );

  console.table({
    gmailPush:
      pushEnabled(),

    syncIntervalMs:
      config.syncIntervalMs,

    syncBatchSize:
      config.syncBatchSize,

    accountConcurrency:
      config.accountConcurrency,

    historicalDownloadConcurrency:
      config.historicalDownloadConcurrency,

    historicalBatchDelayMs:
      config.historicalBatchDelayMs,

    workerPollMs:
      pollMs,

    emailSending:
      false,

    otherRmsJobs:
      false,
  });

  /* =====================================================
     EVENT-DRIVEN WORKER LOOP
  ===================================================== */

  while (!stopping) {
    const versionBeforeTick =
      wakeVersion;

    let hadWork = false;
    try {
      hadWork = await runSyncTick();

    } catch (error) {
      console.error(
        "[BHARAT CONNECT] Synchronization tick failed:",
        error?.code ||
        error?.name ||
        "ERROR"
      );
    }

    if (stopping) break;

    // If a notification arrived during this tick,
    // start the next tick without sleeping.

    if (
      wakeVersion !==
      versionBeforeTick
    ) {
      continue;
    }

    await waitForWork(hadWork ? Math.min(2000, pollMs) : pollMs);
  }
}

main()
  .catch(error => {
    const code = String(
      error?.message || ""
    );

    console.error(
      "[BHARAT CONNECT] Worker stopped:",

      /^[A-Z_]+$/.test(code)
        ? code
        : error?.name || "ERROR"
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await stopPush();

    } catch {
      console.error(
        "[BHARAT CONNECT] Push subscriber shutdown failed"
      );
    }

    stopping = true;
    clearTimeout(heartbeat);
    try {
      await locks?.updateOne(lock, { $set: { expiresAt: new Date(0) } });
    } finally {
      await mongoose.disconnect();
    }

    console.log(
      "[BHARAT CONNECT] Database connection closed"
    );
  });