
const mongoose = require("mongoose");

const { Schema } = mongoose;

const participantSchema = new Schema(
  {
    name: {
      type: String,
      default: "",
      trim: true,
    },

    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
  },
  { _id: false }
);

/* =========================================================
   BHARAT CONNECT - MAILBOX MESSAGE OWNERSHIP
========================================================= */

const mailboxSchema = new Schema(
  {
    accountId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectAccount",
      required: true,
      immutable: true,
    },

    messageId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectMessage",
      required: true,
    },

    threadId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectThread",
      required: true,
    },

    gmailMessageId: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },

    gmailThreadId: {
      type: String,
      required: true,
      trim: true,
    },

    gmailHistoryId: {
      type: String,
      default: "",
    },

    direction: {
      type: String,
      enum: ["incoming", "outgoing", "internal", "unknown"],
      default: "unknown",
    },

    internalDate: {
      type: Date,
      required: true,
    },

    labelIds: {
      type: [String],
      default: [],
    },

    bcc: {
      type: [participantSchema],
      default: [],
      select: false,
    },

    deliveredTo: {
      type: [String],
      default: [],
      select: false,
    },

    isUnread: {
      type: Boolean,
      default: false,
    },

    isStarred: {
      type: Boolean,
      default: false,
    },

    isImportant: {
      type: Boolean,
      default: false,
    },

    isDraft: {
      type: Boolean,
      default: false,
    },

    isSpam: {
      type: Boolean,
      default: false,
    },

    isTrash: {
      type: Boolean,
      default: false,
    },

    isArchived: {
      type: Boolean,
      default: false,
    },

    visibility: {
      type: String,
      enum: [
        "business",
        "unclassified",
        "excluded",
      ],
      default: "unclassified",
    },

    syncStatus: {
      type: String,
      enum: [
        "active",
        "deleted",
        "unavailable",
      ],
      default: "active",
    },

    firstSyncedAt: {
      type: Date,
      default: Date.now,
    },

    lastSyncedAt: Date,

    deletedAt: Date,
  },
  {
    timestamps: true,
    collection: "bharat_connect_mailbox_messages",
  }
);

/* =========================================================
   INDEXES
========================================================= */

mailboxSchema.index(
  {
    accountId: 1,
    gmailMessageId: 1,
  },
  {
    unique: true,
  }
);

mailboxSchema.index({
  accountId: 1,
  syncStatus: 1,
  internalDate: -1,
});

mailboxSchema.index({
  threadId: 1,
  internalDate: 1,
});

mailboxSchema.index({
  messageId: 1,
  accountId: 1,
});

mailboxSchema.index({
  accountId: 1,
  isUnread: 1,
  internalDate: -1,
});

mailboxSchema.index({
  visibility: 1,
  syncStatus: 1,
  internalDate: -1,
});

module.exports =
  mongoose.models.BharatConnectMailbox ||
  mongoose.model(
    "BharatConnectMailbox",
    mailboxSchema
  );
