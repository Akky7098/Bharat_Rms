const mongoose = require("mongoose");

// MongoDB's built-in unique _id makes the claim atomic across all workers.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  slot: { type: String, enum: ["morning", "evening"], required: true },
  recipient: { type: String, required: true },
  status: { type: String, enum: ["sending", "sent", "failed"], required: true },
  sentAt: Date,
  error: String,
}, { timestamps: true });

module.exports = mongoose.model("AttendanceDigestDelivery", schema);
