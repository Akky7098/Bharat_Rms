const crypto = require("node:crypto");
const mongoose = require("mongoose");

const { config } = require("./config");

function serviceError(statusCode, code, message) {
  const error = new Error(message);

  error.statusCode = statusCode;
  error.code = code;

  return error;
}

function objectId(value) {
  if (!mongoose.isObjectIdOrHexString(value)) {
    throw serviceError(
      400,
      "INVALID_ID",
      "Invalid resource ID"
    );
  }

  return new mongoose.Types.ObjectId(value);
}

function normalizeEmail(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function validEmail(value) {
  const email = normalizeEmail(value);

  return (
    email.length <= 320 &&
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)
  );
}

function emailDomain(value) {
  return normalizeEmail(value).split("@").pop();
}

function sha256(value) {
  return crypto
    .createHash("sha256")
    .update(value)
    .digest("hex");
}

function pageSize(value, fallback = 25) {
  const size = Number(value);

  if (!Number.isInteger(size) || size < 1) {
    return fallback;
  }

  return Math.min(size, config.maxPageSize);
}

function uniqueStrings(values = []) {
  return [
    ...new Set(
      values.filter(Boolean).map(String)
    ),
  ];
}

function normalizeCompanyName(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[.,&()\-]/g, " ")
    .replace(/\bpvt\b/g, "private")
    .replace(/\bltd\b/g, "limited")
    .replace(/\s+/g, " ")
    .trim();
}

function statusOf(error) {
  return Number(
    error?.response?.status ||
    error?.statusCode ||
    error?.status ||
    0
  );
}

function isAuthorizationError(error) {
  return (
    statusOf(error) === 401 ||
    error?.response?.data?.error === "invalid_grant"
  );
}

function safeErrorCode(error) {
  if (isAuthorizationError(error)) {
    return "GMAIL_REAUTHORIZATION_REQUIRED";
  }

  const status = statusOf(error);

  if (status > 0) {
    return `HTTP_${status}`;
  }

  if (error?.code === 11000) {
    return "DUPLICATE_RECORD";
  }

  return "OPERATION_FAILED";
}

function encodeCursor(date, id) {
  return Buffer.from(
    JSON.stringify({
      date: new Date(date).toISOString(),
      id: String(id),
    })
  ).toString("base64url");
}

function decodeCursor(value) {
  if (!value) return null;

  try {
    if (
      typeof value !== "string" ||
      value.length > 512
    ) {
      throw new Error();
    }

    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8")
    );

    const date = new Date(parsed.date);

    if (!Number.isFinite(date.getTime())) {
      throw new Error();
    }

    return {
      date,
      id: objectId(parsed.id),
    };
  } catch {
    throw serviceError(
      400,
      "INVALID_CURSOR",
      "Invalid pagination cursor"
    );
  }
}

async function mapLimit(items, limit, handler) {
  let position = 0;
  const results = new Array(items.length);

  const workers = Array.from(
    {
      length: Math.min(
        Math.max(1, limit),
        items.length
      ),
    },
    async () => {
      while (position < items.length) {
        const index = position++;
        results[index] = await handler(items[index]);
      }
    }
  );

  const settled = await Promise.allSettled(workers);

  const failed = settled.find(
    (result) => result.status === "rejected"
  );

  if (failed) throw failed.reason;

  return results;
}

async function upsertUnique(
  Model,
  filter,
  update
) {
  const options = {
    upsert: true,
    returnDocument: "after",
    setDefaultsOnInsert: true,
    runValidators: true,
  };

  try {
    return await Model.findOneAndUpdate(
      filter,
      update,
      options
    ).lean();
  } catch (error) {
    if (error.code !== 11000) throw error;

    const existing = await Model.findOneAndUpdate(
      filter,
      update,
      {
        ...options,
        upsert: false,
      }
    ).lean();

    if (!existing) throw error;

    return existing;
  }
}

module.exports = {
  serviceError,
  objectId,
  normalizeEmail,
  validEmail,
  emailDomain,
  sha256,
  pageSize,
  uniqueStrings,
  normalizeCompanyName,
  statusOf,
  isAuthorizationError,
  safeErrorCode,
  encodeCursor,
  decodeCursor,
  mapLimit,
  upsertUnique,
};