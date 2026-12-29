const { Audit } = require("./models");

async function writeAudit({
  actor = null,
  accountId = null,
  customerId = null,
  action,
  resourceType,
  resourceId = null,
  result = "success",
  reasonCode = "",
  requestId = "",
  affectedCount = 0,
}) {
  return Audit.create({
    actorUserId: actor?._id || null,
    actorRole: actor?.role || "system",

    accountId,
    customerId,

    action,
    resourceType,
    resourceId,
    result,

    reasonCode: String(reasonCode).slice(0, 100),

    requestId: String(requestId).slice(0, 100),

    affectedCount,

    eventAt: new Date(),
  });
}

async function auditBestEffort(payload) {
  try {
    await writeAudit(payload);
  } catch {
    console.error(
      "BHARAT CONNECT: Audit write failed"
    );
  }
}

module.exports = {
  writeAudit,
  auditBestEffort,
};