const Delivery = require("../model/attendanceDigestDeliveryModel");

const deliverAttendanceDigestOnce = async ({ slot, recipient, message, send, now = new Date() }) => {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const group = String(recipient).trim().replace(/@g\.us$/i, "");
  const id = `attendance:${date}:${slot}:${group}`;
  try {
    await Delivery.create({ _id: id, slot, recipient: group, status: "sending" });
  } catch (error) {
    if (error.code === 11000) {
      console.log("Attendance WhatsApp duplicate skipped:", id);
      return false;
    }
    // Fail closed: without a shared claim, sending risks duplicate messages.
    throw error;
  }
  try {
    await send(recipient, message);
  } catch (error) {
    await Delivery.updateOne({ _id: id }, { $set: { status: "failed", error: error.message } });
    // Retain the claim: a timeout may occur after WhatsApp accepted the send.
    throw error;
  }
  await Delivery.updateOne({ _id: id }, { $set: { status: "sent", sentAt: new Date(), error: "" } });
  return true;
};

module.exports = { deliverAttendanceDigestOnce };
