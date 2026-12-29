
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   ENCRYPTED OAUTH TOKEN STRUCTURE

   Actual encryption will be implemented in the
   bharatConnectEncryption utility.
========================================================= */

const encryptedTokenSchema = new Schema(
  {
    ciphertext: {
      type: String,
      required: true,
    },

    iv: {
      type: String,
      required: true,
    },

    authTag: {
      type: String,
      required: true,
    },

    keyVersion: {
      type: Number,
      required: true,
      min: 1,
    },
  },
  { _id: false }
);

/* =========================================================
   GMAIL ACCOUNT
========================================================= */

const accountSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },

    provider: {
      type: String,
      enum: ["gmail"],
      default: "gmail",
      immutable: true,
    },

    emailAddress: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      immutable: true,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },

    googleAccountId: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },

    displayName: {
      type: String,
      trim: true,
      default: "",
    },

    accessTokenEncrypted: {
      type: encryptedTokenSchema,
      select: false,
    },

    refreshTokenEncrypted: {
      type: encryptedTokenSchema,
      select: false,
    },

    accessTokenExpiresAt: Date,

    grantedScopes: {
      type: [String],
      default: [],
    },

    connectionStatus: {
      type: String,
      enum: [
        "pending",
        "connected",
        "reauthorization_required",
        "disconnected",
        "disabled",
        "error",
      ],
      default: "pending",
    },

    syncEnabled: {
      type: Boolean,
      default: false,
    },

    sendEnabled: {
      type: Boolean,
      default: false,
    },

    connectedAt: Date,

    disconnectedAt: Date,

    lastSuccessfulSyncAt: Date,

    lastTokenRefreshAt: Date,

    lastErrorCode: {
      type: String,
      default: "",
      maxlength: 100,
    },

    /* Business authorization and consent */

    businessUseApproved: {
      type: Boolean,
      default: false,
    },

    approvedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    approvedAt: Date,

    consentRecordedAt: Date,

    consentVersion: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
    collection: "bharat_connect_accounts",

    toJSON: {
      transform(doc, ret) {
        delete ret.accessTokenEncrypted;
        delete ret.refreshTokenEncrypted;
        return ret;
      },
    },

    toObject: {
      transform(doc, ret) {
        delete ret.accessTokenEncrypted;
        delete ret.refreshTokenEncrypted;
        return ret;
      },
    },
  }
);

/* =========================================================
   INDEXES
========================================================= */

accountSchema.index(
  {
    provider: 1,
    googleAccountId: 1,
  },
  {
    unique: true,
  }
);

accountSchema.index(
  {
    provider: 1,
    emailAddress: 1,
  },
  {
    unique: true,
  }
);

accountSchema.index({
  userId: 1,
  connectionStatus: 1,
});

accountSchema.index({
  syncEnabled: 1,
  connectionStatus: 1,
  businessUseApproved: 1,
});

module.exports =
  mongoose.models.BharatConnectAccount ||
  mongoose.model(
    "BharatConnectAccount",
    accountSchema
  );
