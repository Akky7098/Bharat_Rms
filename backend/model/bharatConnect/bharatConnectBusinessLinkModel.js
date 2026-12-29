
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - EXISTING ERP RECORD LINKS
========================================================= */

const businessLinkSchema = new Schema(
  {
    customerId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectCustomer",
      required: true,
    },

    recordModel: {
      type: String,
      enum: [
        "Enquiry",
        "SalesOrderForm",
        "ColdCall",
      ],
      required: true,
    },

    recordId: {
      type: Schema.Types.ObjectId,
      required: true,
      refPath: "recordModel",
    },

    recordNumber: {
      type: String,
      trim: true,
      default: "",
    },

    salesPersonId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    mailboxId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectMailbox",
      default: null,
    },

    linkSource: {
      type: String,
      enum: [
        "historical_import",
        "automatic_match",
        "manual",
      ],
      required: true,
    },

    matchStatus: {
      type: String,
      enum: [
        "suggested",
        "confirmed",
        "rejected",
      ],
      default: "suggested",
    },

    confidenceScore: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },

    linkedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    linkedAt: {
      type: Date,
      default: Date.now,
    },

    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    reviewedAt: Date,
  },
  {
    timestamps: true,
    collection: "bharat_connect_business_links",
  }
);

/* =========================================================
   INDEXES
========================================================= */

businessLinkSchema.index(
  {
    customerId: 1,
    recordModel: 1,
    recordId: 1,
    mailboxId: 1,
  },
  {
    unique: true,
  }
);

businessLinkSchema.index({
  recordModel: 1,
  recordId: 1,
});

businessLinkSchema.index({
  customerId: 1,
  matchStatus: 1,
  recordModel: 1,
});

businessLinkSchema.index({
  salesPersonId: 1,
  recordModel: 1,
});

businessLinkSchema.index({
  mailboxId: 1,
});

module.exports =
  mongoose.models.BharatConnectBusinessLink ||
  mongoose.model(
    "BharatConnectBusinessLink",
    businessLinkSchema
  );
