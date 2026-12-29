"use strict";

const integer = (name, fallback, min, max) => {
  const value = Number(process.env[name] || fallback);

  if (!Number.isInteger(value)) return fallback;

  return Math.max(min, Math.min(max, value));
};

const config = Object.freeze({
  enabled:
    process.env.BHARAT_CONNECT_ENABLED === "true",

  syncIntervalMs: integer(
    "BHARAT_CONNECT_SYNC_INTERVAL_MS",
    120000,
    30000,
    900000
  ),

  syncBatchSize: integer(
    "BHARAT_CONNECT_SYNC_BATCH_SIZE",
    25,
    5,
    50
  ),

  accountConcurrency: integer(
    "BHARAT_CONNECT_ACCOUNT_CONCURRENCY",
    2,
    1,
    6
  ),

  historicalDownloadConcurrency: integer(
    "BHARAT_CONNECT_HISTORICAL_DOWNLOAD_CONCURRENCY",
    1,
    1,
    5
  ),

  historicalBatchDelayMs: integer(
    "BHARAT_CONNECT_HISTORICAL_BATCH_DELAY_MS",
    30000,
    2000,
    900000
  ),

  threadRecomputeConcurrency: integer(
    "BHARAT_CONNECT_THREAD_RECOMPUTE_CONCURRENCY",
    1,
    1,
    2
  ),

  workerPollMs: integer(
    "BHARAT_CONNECT_WORKER_POLL_MS",
    30000,
    2000,
    60000
  ),

  requestTimeoutMs: 20000,

  mongoTimeoutMs: 10000,

  leaseMs: 180000,

  maxPageSize: 50,

  maxBodyBytes: 512 * 1024,

  maxOutgoingBytes: 5 * 1024 * 1024,

  maxRawMessageBytes: 7 * 1024 * 1024,

  maxAttachmentBytes: 15 * 1024 * 1024,

  followUpHours: integer(
    "BHARAT_CONNECT_FOLLOWUP_HOURS",
    24,
    1,
    168
  ),

  oauthStateLifetimeMs: 10 * 60 * 1000,

  scopes: [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    ...(process.env.BHARAT_CONNECT_SEND_ENABLED === "true"
      ? ["https://www.googleapis.com/auth/gmail.send"] : []),
  ],
});

function getGoogleConfig() {
  const {
    BHARAT_CONNECT_GOOGLE_CLIENT_ID: clientId,
    BHARAT_CONNECT_GOOGLE_CLIENT_SECRET: clientSecret,
    BHARAT_CONNECT_GOOGLE_REDIRECT_URI: redirectUri,
  } = process.env;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "Bharat Connect Google OAuth is not configured"
    );
  }

  if (process.env.NODE_ENV === "production") {
    const url = new URL(redirectUri);
    if (url.protocol !== "https:" || url.pathname !== "/dashboard" ||
        url.username || url.password || url.search || url.hash ||
        /^(localhost$|127\.|\[::1\]$)/i.test(url.hostname)) {
      throw new Error("INVALID_GOOGLE_REDIRECT_URI");
    }
  }

  return {
    clientId,
    clientSecret,
    redirectUri,
  };
}

module.exports = {
  config,
  getGoogleConfig,
};