
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - CUSTOMER EMAIL MAPPING
========================================================= */

const customerLinkSchema = new Schema(
  {
    mailboxId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectMailbox",
      required: true,
    },

    customerId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectCustomer",
      required: true,
    },

    contactId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectContact",
      default: null,
    },

    matchedEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    matchMethod: {
      type: String,
      enum: [
        "exact_email",
        "verified_domain",
        "existing_thread",
        "gstin",
        "enquiry_number",
        "sales_order_number",
        "purchase_order_number",
        "company_name",
        "phone_number",
        "manual",
      ],
      required: true,
    },

    confidenceScore: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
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

    isPrimary: {
      type: Boolean,
      default: false,
    },

    matchedBy: {
      type: String,
      enum: ["system", "user"],
      default: "system",
    },

    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    reviewedAt: Date,

    matchingRuleVersion: {
      type: Number,
      default: 1,
      min: 1,
    },

    reason: {
      type: String,
      trim: true,
      default: "",
      maxlength: 1000,
    },
  },
  {
    timestamps: true,
    collection: "bharat_connect_customer_links",
  }
);

/* =========================================================
   INDEXES
========================================================= */

customerLinkSchema.index(
  {
    mailboxId: 1,
    customerId: 1,
  },
  {
    unique: true,
  }
);

customerLinkSchema.index({
  customerId: 1,
  matchStatus: 1,
  mailboxId: 1,
});

customerLinkSchema.index({
  matchStatus: 1,
  createdAt: -1,
});

customerLinkSchema.index({
  contactId: 1,
});

customerLinkSchema.index(
  {
    mailboxId: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      isPrimary: true,
      matchStatus: "confirmed",
    },
  }
);

module.exports =
  mongoose.models.BharatConnectCustomerLink ||
  mongoose.model(
    "BharatConnectCustomerLink",
    customerLinkSchema
  );
