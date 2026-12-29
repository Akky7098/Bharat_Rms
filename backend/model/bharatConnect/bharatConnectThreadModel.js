
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - EMAIL THREAD
========================================================= */

const threadSchema = new Schema(
  {
    accountId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectAccount",
      required: true,
      immutable: true,
    },

    gmailThreadId: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },

    subject: {
      type: String,
      trim: true,
      default: "",
    },

    normalizedSubject: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    participantEmails: {
      type: [String],
      default: [],
    },

    category: {
      type: String,
      enum: [
        "enquiry",
        "quotation",
        "purchase_order",
        "payment",
        "dispatch",
        "quality",
        "documents",
        "complaint",
        "general",
        "unknown",
      ],
      default: "unknown",
    },

    firstMessageAt: Date,

    lastMessageAt: Date,

    lastIncomingAt: Date,

    lastOutgoingAt: Date,

    messageCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    unreadCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    replyStatus: {
      type: String,
      enum: [
        "unknown",
        "awaiting_our_reply",
        "awaiting_customer_reply",
        "replied",
        "no_reply_required",
        "resolved",
      ],
      default: "unknown",
    },

    pendingSince: {
      type: Date,
      default: null,
    },

    priority: {
      type: String,
      enum: ["low", "normal", "high", "urgent"],
      default: "normal",
    },

    status: {
      type: String,
      enum: ["active", "archived", "deleted"],
      default: "active",
    },

    gmailHistoryId: {
      type: String,
      default: "",
    },

    lastSyncedAt: Date,
  },
  {
    timestamps: true,
    collection: "bharat_connect_threads",
  }
);

/* =========================================================
   INDEXES
========================================================= */

threadSchema.index(
  {
    accountId: 1,
    gmailThreadId: 1,
  },
  {
    unique: true,
  }
);

threadSchema.index({
  accountId: 1,
  lastMessageAt: -1,
});

threadSchema.index({
  accountId: 1,
  replyStatus: 1,
  pendingSince: 1,
});

threadSchema.index({
  accountId: 1,
  category: 1,
  lastMessageAt: -1,
});

module.exports =
  mongoose.models.BharatConnectThread ||
  mongoose.model(
    "BharatConnectThread",
    threadSchema
  );
