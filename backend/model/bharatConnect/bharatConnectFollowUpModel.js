
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - FOLLOW UPS
========================================================= */

const followUpSchema = new Schema(
  {
    customerId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectCustomer",
      default: null,
    },

    accountId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectAccount",
      required: true,
    },

    threadId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectThread",
      required: true,
    },

    triggerMailboxId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectMailbox",
      default: null,
    },

    assignedUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    description: {
      type: String,
      trim: true,
      default: "",
      maxlength: 5000,
    },

    followUpType: {
      type: String,
      enum: [
        "pending_reply",
        "quotation_followup",
        "payment_followup",
        "purchase_order_followup",
        "customer_response",
        "manual",
      ],
      required: true,
    },

    source: {
      type: String,
      enum: ["automatic", "manual"],
      default: "manual",
    },

    priority: {
      type: String,
      enum: ["low", "normal", "high", "urgent"],
      default: "normal",
    },

    status: {
      type: String,
      enum: [
        "open",
        "in_progress",
        "snoozed",
        "completed",
        "cancelled",
      ],
      default: "open",
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    pendingSince: Date,

    dueAt: {
      type: Date,
      required: true,
    },

    nextReminderAt: Date,

    snoozedUntil: Date,

    lastReminderAt: Date,

    reminderCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    completedAt: Date,

    completedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    resolutionType: {
      type: String,
      enum: [
        "email_replied",
        "phone_call",
        "customer_visit",
        "no_reply_required",
        "resolved_by_team",
        "manual",
      ],
    },

    resolutionMailboxId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectMailbox",
      default: null,
    },

    resolutionNote: {
      type: String,
      default: "",
      maxlength: 2000,
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
    collection: "bharat_connect_followups",
  }
);

/* =========================================================
   INDEXES
========================================================= */

followUpSchema.index({
  assignedUserId: 1,
  isActive: 1,
  dueAt: 1,
});

followUpSchema.index({
  customerId: 1,
  isActive: 1,
  dueAt: 1,
});

followUpSchema.index({
  isActive: 1,
  nextReminderAt: 1,
});

followUpSchema.index({
  accountId: 1,
  status: 1,
});

followUpSchema.index(
  {
    accountId: 1,
    threadId: 1,
    followUpType: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      isActive: true,
      source: "automatic",
    },
  }
);

module.exports =
  mongoose.models.BharatConnectFollowUp ||
  mongoose.model(
    "BharatConnectFollowUp",
    followUpSchema
  );
