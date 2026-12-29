
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   EMAIL PARTICIPANT
========================================================= */

const participantSchema = new Schema(
  {
    name: {
      type: String,
      trim: true,
      default: "",
    },

    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
  },
  { _id: false }
);

/* =========================================================
   BHARAT CONNECT - CENTRAL MESSAGE
========================================================= */

const messageSchema = new Schema(
  {
    deduplicationKey: {
      type: String,
      required: true,
      immutable: true,
    },

    internetMessageId: {
      type: String,
      trim: true,
      default: "",
    },

    inReplyTo: {
      type: String,
      trim: true,
      default: "",
    },

    references: {
      type: [String],
      default: [],
    },

    from: {
      type: participantSchema,
      required: true,
    },

    to: {
      type: [participantSchema],
      default: [],
    },

    cc: {
      type: [participantSchema],
      default: [],
    },

    replyTo: {
      type: [participantSchema],
      default: [],
    },

    subject: {
      type: String,
      default: "",
    },

    normalizedSubject: {
      type: String,
      lowercase: true,
      trim: true,
      default: "",
    },

    snippet: {
      type: String,
      default: "",
      maxlength: 2000,
    },

    bodyText: {
      type: String,
      default: "",
      select: false,
    },

    bodyHtml: {
      type: String,
      default: "",
      select: false,
    },

    bodyStorageKey: {
      type: String,
      default: "",
      select: false,
    },

    contentHash: {
      type: String,
      required: true,
    },

    messageDate: {
      type: Date,
      required: true,
    },

    headerDate: Date,

    hasAttachments: {
      type: Boolean,
      default: false,
    },

    attachmentCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    messageType: {
      type: String,
      enum: [
        "human",
        "automated",
        "newsletter",
        "delivery_failure",
        "out_of_office",
        "unknown",
      ],
      default: "unknown",
    },

    parseStatus: {
      type: String,
      enum: [
        "pending",
        "parsed",
        "partial",
        "failed",
      ],
      default: "pending",
    },

    parserVersion: {
      type: Number,
      default: 1,
      min: 1,
    },

    firstImportedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    collection: "bharat_connect_messages",
  }
);

/* =========================================================
   INDEXES
========================================================= */

messageSchema.index(
  {
    deduplicationKey: 1,
  },
  {
    unique: true,
  }
);

messageSchema.index({
  internetMessageId: 1,
});

messageSchema.index({
  "from.email": 1,
  messageDate: -1,
});

messageSchema.index({
  "to.email": 1,
  messageDate: -1,
});

messageSchema.index({
  "cc.email": 1,
  messageDate: -1,
});

messageSchema.index({
  messageDate: -1,
});

module.exports =
  mongoose.models.BharatConnectMessage ||
  mongoose.model(
    "BharatConnectMessage",
    messageSchema
  );
