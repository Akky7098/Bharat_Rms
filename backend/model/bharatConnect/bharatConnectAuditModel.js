
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - AUDIT LOGS
========================================================= */

const auditSchema = new Schema(
  {
    actorUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    actorRole: {
      type: String,
      enum: [
        "user",
        "admin",
        "super_admin",
        "system",
      ],
      required: true,
    },

    accountId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectAccount",
      default: null,
    },

    customerId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectCustomer",
      default: null,
    },

    action: {
      type: String,
      enum: [
        "account_connected",
        "account_disconnected",
        "account_approved",
        "account_disabled",
        "token_refreshed",
        "reauthorization_required",

        "sync_started",
        "sync_completed",
        "sync_failed",

        "customer_created",
        "customer_updated",
        "customer_merged",

        "contact_created",
        "contact_verified",

        "customer_mapping_confirmed",
        "customer_mapping_rejected",

        "email_viewed",
        "email_sent",
        "email_replied",
        "email_forwarded",
        "email_send_failed",

        "attachment_downloaded",

        "followup_created",
        "followup_completed",
        "followup_cancelled",

        "management_mailbox_access",
        "report_exported",
        "access_denied",
      ],
      required: true,
    },

    resourceType: {
      type: String,
      enum: [
        "account",
        "customer",
        "contact",
        "thread",
        "message",
        "mailbox",
        "attachment",
        "followup",
        "customer_link",
        "business_link",
        "sync",
        "report",
        "other",
      ],
      required: true,
    },

    resourceId: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    result: {
      type: String,
      enum: ["success", "failed", "denied"],
      required: true,
    },

    requestId: {
      type: String,
      default: "",
      maxlength: 100,
    },

    reasonCode: {
      type: String,
      default: "",
      maxlength: 100,
    },

    affectedCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    eventAt: {
      type: Date,
      default: Date.now,
      immutable: true,
    },
  },
  {
    timestamps: {
      createdAt: true,
      updatedAt: false,
    },

    collection: "bharat_connect_audit_logs",
  }
);

/* =========================================================
   INDEXES
========================================================= */

auditSchema.index({
  actorUserId: 1,
  eventAt: -1,
});

auditSchema.index({
  accountId: 1,
  eventAt: -1,
});

auditSchema.index({
  customerId: 1,
  eventAt: -1,
});

auditSchema.index({
  action: 1,
  eventAt: -1,
});

auditSchema.index({
  resourceType: 1,
  resourceId: 1,
  eventAt: -1,
});

module.exports =
  mongoose.models.BharatConnectAudit ||
  mongoose.model(
    "BharatConnectAudit",
    auditSchema
  );
