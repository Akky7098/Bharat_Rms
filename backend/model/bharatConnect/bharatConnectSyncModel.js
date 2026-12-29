"use strict";

const mongoose = require("mongoose");
const { Schema } = mongoose;

const syncSchema = new Schema(
  {
    accountId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectAccount",
      required: true,
      immutable: true,
    },

    syncStatus: {
      type: String,
      enum: [
        "idle",
        "initializing",
        "backfilling",
        "syncing",
        "paused",
        "retry_wait",
        "reauthorization_required",
        "full_resync_required",
        "failed",
      ],
      default: "idle",
    },

    initialSyncCompleted: {
      type: Boolean,
      default: false,
    },

    initialSyncStartedAt: Date,
    initialSyncCompletedAt: Date,

    importFromDate: {
      type: Date,
      default: null,
    },

    recoveryQuery: String,
    recoveryPageToken: String,

    backfillQuery: {
      type: String,
      default: "",
    },

    backfillPageToken: {
      type: String,
      default: "",
    },

    backfillStartHistoryId: {
      type: String,
      default: "",
    },

    // Never convert Gmail history IDs to JavaScript Number.

    lastHistoryId: {
      type: String,
      default: "",
    },

    historyPageToken: {
      type: String,
      default: "",
    },

    lastSyncStartedAt: Date,
    lastSyncCompletedAt: Date,
    lastSuccessfulSyncAt: Date,

    nextSyncAt: {
      type: Date,
      default: Date.now,
    },

    totalMessagesProcessed: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalMessagesImported: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalMessagesFailed: {
      type: Number,
      default: 0,
      min: 0,
    },

    consecutiveFailures: {
      type: Number,
      default: 0,
      min: 0,
    },

    retryAfter: Date,

    lastErrorCode: {
      type: String,
      default: "",
      maxlength: 100,
    },

    lastErrorAt: Date,

    // Database-level synchronization lease.

    lockOwner: {
      type: String,
      default: null,
    },

    lockExpiresAt: {
      type: Date,
      default: null,
    },

    lockVersion: {
      type: Number,
      default: 0,
      min: 0,
    },

    lastHeartbeatAt: Date,

    // Gmail watch registration.

    watchEnabled: {
      type: Boolean,
      default: false,
    },

    watchExpiresAt: Date,

    watchHistoryId: {
      type: String,
      default: "",
    },

    watchRenewAt: Date,

    watchRetryAt: Date,

    watchErrorCode: {
      type: String,
      default: "",
      maxlength: 100,
    },

    // Highest notification received from Gmail.
    // This is NOT the processed synchronization checkpoint.

    pushHistoryId: {
      type: String,
      default: "",
    },

    lastPushReceivedAt: Date,

    pushRetryAt: Date,

    // Browser notification revision.
    // Increment after successful synchronization writes.

    liveRevision: {
      type: Number,
      default: 0,
      min: 0,
    },
  },

  {
    timestamps: true,
    collection: "bharat_connect_sync_states",
  }
);

syncSchema.index(
  { accountId: 1 },
  { unique: true }
);

syncSchema.index({
  syncStatus: 1,
  nextSyncAt: 1,
});

syncSchema.index({
  lockExpiresAt: 1,
});

syncSchema.index({
  watchEnabled: 1,
  watchExpiresAt: 1,
});

module.exports =
  mongoose.models.BharatConnectSync ||
  mongoose.model(
    "BharatConnectSync",
    syncSchema
  );