
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - CUSTOMER CONTACTS
========================================================= */

const contactSchema = new Schema(
  {
    customerId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectCustomer",
      required: true,
    },

    contactName: {
      type: String,
      trim: true,
      default: "",
      maxlength: 300,
    },

    emailAddress: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 320,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },

    emailDomain: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    phoneNumbers: {
      type: [String],
      default: [],
    },

    department: {
      type: String,
      enum: [
        "purchase",
        "accounts",
        "quality",
        "stores",
        "production",
        "management",
        "logistics",
        "sales",
        "other",
        "unknown",
      ],
      default: "unknown",
    },

    designation: {
      type: String,
      trim: true,
      default: "",
    },

    isPrimaryContact: {
      type: Boolean,
      default: false,
    },

    verificationStatus: {
      type: String,
      enum: [
        "unverified",
        "verified",
        "needs_review",
        "rejected",
      ],
      default: "unverified",
    },

    sources: [
      {
        type: String,
        enum: [
          "enquiry",
          "sales_order",
          "gmail",
          "manual",
        ],
      },
    ],

    firstSeenAt: Date,

    lastSeenAt: Date,

    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    verifiedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    verifiedAt: Date,
  },
  {
    timestamps: true,
    collection: "bharat_connect_contacts",
  }
);

/* =========================================================
   NORMALIZE EMAIL DOMAIN
========================================================= */

contactSchema.pre("validate", function () {
  if (this.emailAddress) {
    this.emailDomain =
      this.emailAddress.split("@").pop().toLowerCase();
  }
});

/* =========================================================
   INDEXES
========================================================= */

contactSchema.index(
  {
    customerId: 1,
    emailAddress: 1,
  },
  {
    unique: true,
  }
);

contactSchema.index({
  emailAddress: 1,
  verificationStatus: 1,
  status: 1,
});

contactSchema.index({
  emailDomain: 1,
  verificationStatus: 1,
});

contactSchema.index({
  customerId: 1,
  department: 1,
});

module.exports =
  mongoose.models.BharatConnectContact ||
  mongoose.model(
    "BharatConnectContact",
    contactSchema
  );
