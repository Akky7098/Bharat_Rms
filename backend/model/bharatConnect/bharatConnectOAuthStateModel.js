const mongoose = require("mongoose");

const { Schema } = mongoose;

const oauthStateSchema = new Schema(
  {
    stateHash: {
      type: String,
      required: true,
      unique: true,
    },

    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    verifierEncrypted: {
      type: {
        ciphertext: String,
        iv: String,
        authTag: String,
        keyVersion: Number,
      },
      required: true,
      select: false,
    },

    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: "bharat_connect_oauth_states",
  }
);

oauthStateSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 }
);

module.exports =
  mongoose.models.BharatConnectOAuthState ||
  mongoose.model(
    "BharatConnectOAuthState",
    oauthStateSchema
  );