const mongoose = require("mongoose");

const { Schema } = mongoose;

const outboxSchema = new Schema(
  {
    accountId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectAccount",
      required: true,
    },

    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    idempotencyKey: {
      type: String,
      required: true,
      maxlength: 100,
    },

    requestHash: {
      type: String,
      required: true,
    },

    internetMessageId: {
      type: String,
      required: true,
    },

    gmailThreadId: String,

    gmailMessageId: String,

    rawEncrypted: {
      type: {
        ciphertext: String,
        iv: String,
        authTag: String,
        keyVersion: Number,
      },
      select: false,
    },

    operation: {
      type: String,
      enum: ["new", "reply", "forward"],
      required: true,
    },

    status: {
      type: String,
      enum: [
        "queued",
        "sending",
        "sent",
        "failed",
        "unknown",
      ],
      default: "queued",
    },

    attempts: {
      type: Number,
      default: 0,
    },

    nextAttemptAt: {
      type: Date,
      default: Date.now,
    },

    startedAt: Date,

    sentAt: Date,

    lastErrorCode: String,
  },
  {
    timestamps: true,
    collection: "bharat_connect_outbox",
  }
);

outboxSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true }
);

outboxSchema.index(
  { internetMessageId: 1 },
  { unique: true }
);

outboxSchema.index({
  status: 1,
  nextAttemptAt: 1,
});

outboxSchema.index({
  accountId: 1,
  createdAt: -1,
});

module.exports =
  mongoose.models.BharatConnectOutbox ||
  mongoose.model(
    "BharatConnectOutbox",
    outboxSchema
  );