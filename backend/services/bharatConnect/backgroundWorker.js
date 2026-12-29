"use strict";

const {
  runSyncTick,
} = require("./gmailSyncService");

const {
  runOutboxTick,
} = require("./emailSendService");

/* =========================================================
   BHARAT CONNECT - BACKGROUND WORKER
========================================================= */

const { runIncrementalCustomerSync } = require("./customerImportService");

let isRunning = false;

let isStopping = false;

/* =========================================================
   BACKGROUND WORKER FEATURE FLAG

   Preserve existing RMS background job configuration.
========================================================= */

const isEnabled = () => {
  return (
    process.env.BHARAT_CONNECT_ENABLED === "true" &&
    process.env.ENABLE_BACKGROUND_JOBS === "true"
  );
};

/* =========================================================
   INDEPENDENT EMAIL OUTBOX FEATURE FLAG

   Incoming email synchronization must not automatically
   enable outbound email sending.

   This is a worker-level restriction. The actual sending
   service must retain its own authorization checks.
========================================================= */

const isOutboxEnabled = () => {
  return (
    isEnabled() &&
    process.env.BHARAT_CONNECT_SEND_ENABLED === "true"
  );
};

/* =========================================================
   EXECUTE INDIVIDUAL BACKGROUND JOB
========================================================= */

const executeJob = async (
  name,
  handler
) => {
  try {

    await handler();

    return {
      job: name,

      success: true,
    };

  } catch (error) {

    /*
     * Do not log Gmail credentials, tokens or email bodies.
     */

    console.error(
      `[BHARAT CONNECT] ${name} FAILED`,

      error?.code ||
      error?.name ||
      "UNKNOWN_ERROR"
    );

    return {
      job: name,

      success: false,
    };

  }
};

/* =========================================================
   EXECUTE BACKGROUND WORKER TICK

   Prevent overlapping worker execution.
========================================================= */

const runWorkerTick = async () => {

  if (
    !isEnabled() ||
    isStopping
  ) {

    return {
      skipped: true,

      reason: "DISABLED_OR_STOPPING",
    };

  }

  if (isRunning) {

    return {
      skipped: true,

      reason: "ALREADY_RUNNING",
    };

  }

  isRunning = true;

  const startedAt = Date.now();

  try {

    const results = [];

    /* =====================================================
       GMAIL SYNCHRONIZATION

       Account concurrency, batch size and synchronization
       checkpoints are controlled by gmailSyncService.
    ===================================================== */

    if (process.env.BHARAT_CONNECT_EMBEDDED_SYNC_ENABLED === "true" &&
        process.env.BHARAT_CONNECT_WORKER_ENABLED !== "true") {
      results.push(await executeJob("GMAIL_SYNC", runSyncTick));
    }

    if (!isStopping && process.env.BHARAT_CONNECT_ERP_SYNC_ENABLED === "true") {
      results.push(await executeJob("ERP_CUSTOMER_SYNC", runIncrementalCustomerSync));
    }

    /* =====================================================
       EMAIL OUTBOX

       Process outgoing emails only when independent
       sending permission has been explicitly enabled.
    ===================================================== */

    if (
      !isStopping &&
      isOutboxEnabled()
    ) {

      results.push(
        await executeJob(
          "EMAIL_OUTBOX",

          runOutboxTick
        )
      );

    }

    /* =====================================================
       WORKER RESULT
    ===================================================== */

    return {
      skipped: false,

      success: results.every(
        (result) => result.success
      ),

      durationMs:
        Date.now() - startedAt,

      results,
    };

  } finally {

    isRunning = false;

  }
};

/* =========================================================
   START WORKER
========================================================= */

const startWorker = () => {

  isStopping = false;

};

/* =========================================================
   STOP WORKER

   Prevent subsequent jobs from starting.
========================================================= */

const stopWorker = () => {

  isStopping = true;

};

/* =========================================================
   WORKER STATUS
========================================================= */

const getWorkerStatus = () => {
  return {
    enabled:
      isEnabled(),

    running:
      isRunning,

    stopping:
      isStopping,
  };
};

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  runWorkerTick,

  startWorker,

  stopWorker,

  getWorkerStatus,
};