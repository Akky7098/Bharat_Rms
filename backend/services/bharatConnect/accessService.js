const {
  Account,
  Mailbox,
  CustomerLink,
} = require("./models");

const {
  serviceError,
  objectId,
} = require("./helpers");

const { config } = require("./config");

function requireActor(req) {
  if (!config.enabled) {
    throw serviceError(
      503,
      "BHARAT_CONNECT_DISABLED",
      "Bharat Connect is not enabled"
    );
  }

  const secret = process.env.JWT_SECRET || "";

  if (
    Buffer.byteLength(secret) < 32 ||
    secret === "abc123"
  ) {
    throw serviceError(
      503,
      "SECURE_AUTH_REQUIRED",
      "Secure RMS authentication is required"
    );
  }

  if (!req.user?._id || req.auth?.tokenSource !== "current") {
    throw serviceError(
      401,
      "SECURE_SESSION_REQUIRED",
      "Please login again"
    );
  }

  if (
    !["user", "admin", "super_admin"]
      .includes(req.user.role)
  ) {
    throw serviceError(
      403,
      "ACCESS_DENIED",
      "Access denied"
    );
  }

  return req.user;
}

function requireSuperAdmin(actor) {
  if (actor?.role !== "super_admin") {
    throw serviceError(
      403,
      "SUPER_ADMIN_REQUIRED",
      "Super administrator access required"
    );
  }
}

function validateView(actor, view) {
  if (!["my_mailbox", "all_customers"].includes(view)) {
    throw serviceError(
      400,
      "INVALID_VIEW",
      "Invalid mailbox view"
    );
  }

  if (view === "all_customers") {
    requireSuperAdmin(actor);
  }
}

async function getAuthorizedAccounts(
  actor,
  view = "my_mailbox"
) {
  validateView(actor, view);

  const filter = {
    businessUseApproved: true,

    connectionStatus: {
      $in: [
        "connected",
        "reauthorization_required",
        "error",
      ],
    },
  };

  if (view === "my_mailbox") {
    filter.userId = objectId(actor._id);
  }

  return Account.find(filter)
    .select(
      "_id userId emailAddress displayName connectionStatus"
    )
    .lean()
    .maxTimeMS(config.mongoTimeoutMs);
}

async function getMailboxFilter(
  actor,
  view = "my_mailbox"
) {
  const accounts = await getAuthorizedAccounts(
    actor,
    view
  );

  const filter = {
    accountId: {
      $in: accounts.map((account) => account._id),
    },

    syncStatus: "active",
  };

  if (view === "all_customers") {
    filter.visibility = "business";
    filter.isDraft = false;
    filter.isSpam = false;
    filter.isTrash = false;
  } else {
    filter.visibility = {
      $ne: "excluded",
    };
  }

  return filter;
}

async function assertMailboxAccess(
  actor,
  mailboxId,
  view = "my_mailbox"
) {
  const scope = await getMailboxFilter(
    actor,
    view
  );

  const mailbox = await Mailbox.findOne({
    ...scope,
    _id: objectId(mailboxId),
  }).lean();

  if (!mailbox) {
    throw serviceError(
      404,
      "MAILBOX_MESSAGE_NOT_FOUND",
      "Email not found"
    );
  }

  return mailbox;
}

async function assertOwnAccount(
  actor,
  accountId,
  { sending = false } = {}
) {
  const filter = {
    _id: objectId(accountId),
    userId: objectId(actor._id),
    businessUseApproved: true,
    connectionStatus: "connected",
  };

  if (sending) {
    filter.sendEnabled = true;
  }

  const account = await Account
    .findOne(filter)
    .lean();

  if (!account) {
    throw serviceError(
      403,
      "ACCOUNT_NOT_AUTHORIZED",
      "This Gmail account is not available to you"
    );
  }

  return account;
}

async function assertCustomerAccess(
  actor,
  customerId,
  view = "my_mailbox"
) {
  const id = objectId(customerId);

  validateView(actor, view);

  if (view === "all_customers") {
    return id;
  }

  const scope = await getMailboxFilter(actor, view);

  const links = await CustomerLink.aggregate([
    {
      $match: {
        customerId: id,
        matchStatus: "confirmed",
      },
    },
    {
      $lookup: {
        from: Mailbox.collection.name,
        localField: "mailboxId",
        foreignField: "_id",
        pipeline: [
          { $match: scope },
          { $project: { _id: 1 } },
        ],
        as: "mailbox",
      },
    },
    {
      $match: {
        "mailbox.0": { $exists: true },
      },
    },
    { $limit: 1 },
    { $project: { _id: 1 } },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  if (!links.length) {
    throw serviceError(
      404,
      "CUSTOMER_NOT_FOUND",
      "Customer not found"
    );
  }

  return id;
}

module.exports = {
  requireActor,
  requireSuperAdmin,
  validateView,
  getAuthorizedAccounts,
  getMailboxFilter,
  assertMailboxAccess,
  assertOwnAccount,
  assertCustomerAccess,
};