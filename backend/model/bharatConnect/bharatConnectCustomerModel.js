
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - CUSTOMER MASTER
========================================================= */

const addressSchema = new Schema(
  {
    address: {
      type: String,
      required: true,
      trim: true,
    },

    gstin: {
      type: String,
      trim: true,
      uppercase: true,
    },

    addressType: {
      type: String,
      enum: ["registered", "billing", "shipping", "office", "other"],
      default: "office",
    },
  },
  { _id: false }
);

const domainSchema = new Schema(
  {
    domain: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    verified: {
      type: Boolean,
      default: false,
    },

    autoMatchEnabled: {
      type: Boolean,
      default: false,
    },

    verifiedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    verifiedAt: Date,
  },
  { _id: false }
);

const customerSchema = new Schema(
  {
    companyName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    normalizedCompanyName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 500,
    },

    companyAliases: {
      type: [String],
      default: [],
    },

    gstinNumbers: [
      {
        type: String,
        trim: true,
        uppercase: true,
      },
    ],

    website: {
      type: String,
      trim: true,
      default: "",
    },

    addresses: {
      type: [addressSchema],
      default: [],
    },

    domains: {
      type: [domainSchema],
      default: [],
    },

    primarySalesPersonId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    assignedSalesPersonIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    customerType: {
      type: String,
      enum: ["prospect", "existing", "other"],
      default: "prospect",
    },

    identityStatus: {
      type: String,
      enum: [
        "pending_verification",
        "verified",
        "needs_review",
      ],
      default: "pending_verification",
    },

    status: {
      type: String,
      enum: ["active", "inactive", "merged"],
      default: "active",
    },

    sources: [
      {
        type: String,
        enum: [
          "enquiry",
          "sales_order",
          "cold_call",
          "gmail",
          "manual",
        ],
      },
    ],

    mergedIntoCustomerId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectCustomer",
      default: null,
    },

    mergedAt: Date,

    mergedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    /* Management-level derived summaries */

    lastCommunicationAt: {
      type: Date,
      default: null,
    },

    lastIncomingEmailAt: {
      type: Date,
      default: null,
    },

    lastOutgoingEmailAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    verifiedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    verifiedAt: Date,
  },
  {
    timestamps: true,
    collection: "bharat_connect_customers",
  }
);

/* =========================================================
   INDEXES
========================================================= */

customerSchema.index({
  normalizedCompanyName: 1,
});

customerSchema.index({
  gstinNumbers: 1,
});

customerSchema.index({
  "domains.domain": 1,
});

customerSchema.index({
  assignedSalesPersonIds: 1,
  status: 1,
});

customerSchema.index({
  status: 1,
  lastCommunicationAt: -1,
});

customerSchema.index({
  identityStatus: 1,
  updatedAt: -1,
});

module.exports =
  mongoose.models.BharatConnectCustomer ||
  mongoose.model(
    "BharatConnectCustomer",
    customerSchema
  );
