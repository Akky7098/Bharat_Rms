
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   BHARAT CONNECT - EMAIL ATTACHMENTS
========================================================= */

const attachmentSchema = new Schema(
  {
    mailboxId: {
      type: Schema.Types.ObjectId,
      ref: "BharatConnectMailbox",
      required: true,
    },

    gmailAttachmentId: {
      type: String,
      default: "",
    },

    gmailPartId: {
      type: String,
      required: true,
    },

    originalFileName: {
      type: String,
      trim: true,
      default: "attachment",
      maxlength: 500,
    },

    mimeType: {
      type: String,
      default: "application/octet-stream",
    },

    sizeBytes: {
      type: Number,
      required: true,
      min: 0,
    },

    contentId: {
      type: String,
      default: "",
    },

    isInline: {
      type: Boolean,
      default: false,
    },

    documentType: {
      type: String,
      enum: [
        "purchase_order",
        "quotation",
        "invoice",
        "mtc",
        "drawing",
        "inspection_report",
        "payment_proof",
        "dispatch_document",
        "other",
        "unknown",
      ],
      default: "unknown",
    },

    storageProvider: {
      type: String,
      enum: ["gmail", "private_disk", "gridfs"],
      default: "gmail",
    },

    storageKey: {
      type: String,
      default: "",
      select: false,
    },

    gridFsFileId: {
      type: Schema.Types.ObjectId,
      select: false,
    },

    sha256: {
      type: String,
      default: "",
    },

    downloadStatus: {
      type: String,
      enum: [
        "not_downloaded",
        "downloading",
        "downloaded",
        "failed",
        "unavailable",
      ],
      default: "not_downloaded",
    },

    scanStatus: {
      type: String,
      enum: [
        "not_scanned",
        "clean",
        "blocked",
        "failed",
      ],
      default: "not_scanned",
    },

    downloadedAt: Date,

    lastAccessedAt: Date,
  },
  {
    timestamps: true,
    collection: "bharat_connect_attachments",
  }
);

/* =========================================================
   INDEXES
========================================================= */

attachmentSchema.index(
  {
    mailboxId: 1,
    gmailPartId: 1,
  },
  {
    unique: true,
  }
);

attachmentSchema.index({
  documentType: 1,
  createdAt: -1,
});

attachmentSchema.index({
  sha256: 1,
});

attachmentSchema.index({
  downloadStatus: 1,
  updatedAt: 1,
});

module.exports =
  mongoose.models.BharatConnectAttachment ||
  mongoose.model(
    "BharatConnectAttachment",
    attachmentSchema
  );
