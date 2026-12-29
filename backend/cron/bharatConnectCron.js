
"use strict";

/* =========================================================
   BHARAT CONNECT - BACKGROUND SCHEDULER
========================================================= */

let timer = null;
let started = false;
let worker = null;

/* =========================================================
   FEATURE FLAG
========================================================= */

const isEnabled = () => {
  return (
    process.env.BHARAT_CONNECT_ENABLED === "true" &&
    process.env.ENABLE_BACKGROUND_JOBS === "true"
  );
};

/* =========================================================
   INTERVAL CONFIGURATION
========================================================= */

const getIntervalMs = () => {
  const value = Number(
    process.env.BHARAT_CONNECT_SYNC_INTERVAL_MS ||
      60000
  );

  if (!Number.isFinite(value) || value <= 0) {
    return 60000;
  }

  return Math.min(
    2147483647,
    Math.max(10000, Math.floor(value))
  );
};

/* =========================================================
   SCHEDULE NEXT EXECUTION
========================================================= */

const scheduleNext = (delay) => {
  if (!started || !isEnabled()) {
    return;
  }

  timer = setTimeout(async () => {
    timer = null;

    if (!started || !isEnabled()) {
      return;
    }

    try {
      await worker.runWorkerTick();
    } catch (error) {
      console.error(
        "[BHARAT CONNECT] WORKER FAILED =>",
        error.message
      );
    } finally {
      if (started && isEnabled()) {
        scheduleNext(getIntervalMs());
      }
    }
  }, delay);

  timer.unref();
};

/* =========================================================
   START CRON
========================================================= */

const startBharatConnectCron = () => {
  if (!isEnabled()) {
    console.log(
      "[BHARAT CONNECT] Background jobs disabled."
    );

    return false;
  }

  if (started) {
    console.log(
      "[BHARAT CONNECT] Scheduler already started."
    );

    return false;
  }

  worker = require(
    "../services/bharatConnect/backgroundWorker"
  );

  worker.startWorker();

  started = true;

  console.log(
    `[BHARAT CONNECT] Scheduler started. Interval: ${getIntervalMs()}ms`
  );

  scheduleNext(5000);

  return true;
};

/* =========================================================
   STOP CRON
========================================================= */

const stopBharatConnectCron = () => {
  started = false;

  if (timer) {
    clearTimeout(timer);
    timer = null;
  }

  if (worker) {
    worker.stopWorker();
  }

  console.log(
    "[BHARAT CONNECT] Scheduler stopped."
  );
};

/* =========================================================
   EXPORTS
========================================================= */

module.exports = startBharatConnectCron;

module.exports.stopBharatConnectCron =
  stopBharatConnectCron;
