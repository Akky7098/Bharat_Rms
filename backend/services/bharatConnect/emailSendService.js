const {
  Account,
  Outbox,
  User,
  Sync,
} = require("./models");

const { config } = require("./config");

const {
  isUserActive,
} = require("../../util/userAccountStatus");

const {
  assertOwnAccount,
} = require("./accessService");

const {
  composeEmail,
} = require("./emailComposerService");

const {
  getGmailClient,
  gmailRequestOptions,
  markReauthorizationRequired,
} = require("./gmailClientService");

const {
  encrypt,
  decrypt,
} = require("./encryptionService");

const {
  sha256,
  objectId,
  serviceError,
  safeErrorCode,
  statusOf,
  isAuthorizationError,
} = require("./helpers");

const {
  auditBestEffort,
} = require("./auditService");

let outboxRunning = false;

/* =========================================================
   OUTBOX ENCRYPTION CONTEXT
========================================================= */

function outboxContext(operation) {
  return (
    `outbox:${operation.userId}:` +
    `${operation.accountId}:` +
    operation.idempotencyKey
  );
}

function publicOperation(operation) {
  return {
    _id: operation._id,

    accountId: operation.accountId,

    operation: operation.operation,

    status: operation.status,

    gmailMessageId:
      operation.gmailMessageId,

    sentAt: operation.sentAt,

    lastErrorCode:
      operation.lastErrorCode,

    createdAt: operation.createdAt,
  };
}

/* =========================================================
   QUEUE OUTGOING EMAIL

   Only authorized account owners can send.
   Idempotency prevents duplicate submissions.
========================================================= */

async function queueEmail(
  actor,
  accountId,
  input,
  files = []
) {
  if (
    process.env.BHARAT_CONNECT_SEND_ENABLED !==
    "true"
  ) {
    throw serviceError(
      403,
      "SENDING_DISABLED",
      "Email sending is disabled pending approval."
    );
  }

  const account = await assertOwnAccount(
    actor,
    accountId,
    {
      sending: true,
    }
  );

  const idempotencyKey = String(
    input.idempotencyKey || ""
  );

  if (
    !/^[A-Za-z0-9_-]{16,100}$/
      .test(idempotencyKey)
  ) {
    throw serviceError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "A unique send request ID is required"
    );
  }

  if (
    !Array.isArray(files) ||
    files.length > 10 ||
    files.some(
      file => !Buffer.isBuffer(file.buffer)
    )
  ) {
    throw serviceError(
      400,
      "INVALID_ATTACHMENTS",
      "Invalid attachments"
    );
  }

  const totalBytes = files.reduce(
    (total, file) =>
      total + file.buffer.length,
    0
  );

  if (
    totalBytes > config.maxOutgoingBytes
  ) {
    throw serviceError(
      413,
      "ATTACHMENTS_TOO_LARGE",
      "Attachments exceed the configured limit"
    );
  }

  const requestHash = sha256(
    JSON.stringify({
      accountId: String(account._id),

      operation: input.operation || "new",

      mailboxId: input.mailboxId || null,

      to: input.to || [],

      cc: input.cc || [],

      bcc: input.bcc || [],

      subject: input.subject || "",

      text: input.text || "",

      attachments: files.map(file => ({
        name:
          file.originalname ||
          file.filename,

        digest: sha256(file.buffer),
      })),
    })
  );

  const keyFilter = {
    userId: actor._id,
    idempotencyKey,
  };

  const previous = await Outbox.findOne(
    keyFilter
  ).lean();

  if (previous) {
    if (
      previous.requestHash !== requestHash
    ) {
      throw serviceError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "This request ID was used for different email content"
      );
    }

    return publicOperation(previous);
  }

  const composed = await composeEmail({
    actor,
    account,
    input,
    files,
  });

  const payload = {
    accountId: account._id,

    userId: actor._id,

    idempotencyKey,

    requestHash,

    internetMessageId:
      composed.internetMessageId,

    gmailThreadId:
      composed.gmailThreadId,

    operation:
      composed.operation,

    status: "queued",

    nextAttemptAt: new Date(),
  };

  payload.rawEncrypted = encrypt(
    composed.raw,
    outboxContext(payload)
  );

  try {
    const operation =
      await Outbox.create(payload);

    return publicOperation(operation);
  } catch (error) {
    if (error.code !== 11000) {
      throw error;
    }

    const existing =
      await Outbox.findOne(keyFilter).lean();

    if (
      !existing ||
      existing.requestHash !== requestHash
    ) {
      throw serviceError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "Send request already exists"
      );
    }

    return publicOperation(existing);
  }
}

/* =========================================================
   ATOMICALLY CLAIM QUEUED EMAIL
========================================================= */

async function claimOperation() {
  return Outbox.findOneAndUpdate(
    {
      status: "queued",

      nextAttemptAt: {
        $lte: new Date(),
      },
    },
    {
      $set: {
        status: "sending",

        startedAt: new Date(),
      },

      $inc: {
        attempts: 1,
      },
    },
    {
      sort: {
        nextAttemptAt: 1,

        createdAt: 1,
      },

      returnDocument: "after",
    }
  )
    .select("+rawEncrypted")
    .lean();
}

/* =========================================================
   PROCESS OUTGOING EMAIL
========================================================= */

async function processOperation(operation) {
  let requestDispatched = false;

  try {
    const ownerRecord = await User.findById(
      operation.userId
    )
      .select("_id status")
      .lean();

    const owner =
      ownerRecord &&
      isUserActive(ownerRecord);

    const account = await Account.findOne({
      _id: operation.accountId,

      userId: operation.userId,

      businessUseApproved: true,

      sendEnabled: true,

      connectionStatus: "connected",
    })
      .select("_id")
      .lean();

    if (!owner || !account) {
      await Outbox.updateOne(
        {
          _id: operation._id,

          status: "sending",
        },
        {
          $set: {
            status: "failed",

            lastErrorCode:
              "ACCOUNT_NOT_AUTHORIZED",
          },
        }
      );

      return;
    }

    const { gmail } =
      await getGmailClient(
        operation.accountId
      );

    const raw = decrypt(
      operation.rawEncrypted,
      outboxContext(operation)
    );

    /*
      Recheck permissions immediately before
      dispatching the external Gmail request.
    */

    const stillAuthorized =
      await Account.exists({
        _id: operation.accountId,

        userId: operation.userId,

        businessUseApproved: true,

        sendEnabled: true,

        connectionStatus: "connected",
      });

    const currentOwner =
      await User.findById(operation.userId)
        .select("_id status")
        .lean();

    const stillActive =
      currentOwner &&
      isUserActive(currentOwner);

    const stillSending =
      await Outbox.exists({
        _id: operation._id,

        status: "sending",
      });

    if (
      !stillAuthorized ||
      !stillActive ||
      !stillSending ||
      process.env.BHARAT_CONNECT_SEND_ENABLED !==
        "true"
    ) {
      await Outbox.updateOne(
        {
          _id: operation._id,

          status: "sending",
        },
        {
          $set: {
            status: "failed",

            lastErrorCode:
              "SEND_AUTHORIZATION_REVOKED",
          },
        }
      );

      return;
    }

    requestDispatched = true;

    const { data } =
      await gmail.users.messages.send(
        {
          userId: "me",

          requestBody: {
            raw,

            ...(operation.gmailThreadId
              ? {
                  threadId:
                    operation.gmailThreadId,
                }
              : {}),
          },
        },
        gmailRequestOptions
      );

    if (!data.id) {
      throw new Error(
        "GMAIL_SEND_RESULT_UNKNOWN"
      );
    }

    await Outbox.updateOne(
      {
        _id: operation._id,

        status: {
          $in: ["sending", "unknown"],
        },
      },
      {
        $set: {
          status: "sent",

          gmailMessageId: data.id,

          gmailThreadId: data.threadId,

          sentAt: new Date(),

          lastErrorCode: "",
        },

        $unset: {
          rawEncrypted: 1,
        },
      }
    );

    /*
      Schedule the next synchronization promptly
      so the outgoing message becomes available
      in the customer's conversation.
    */

    await Sync.updateOne(
      {
        accountId: operation.accountId,
      },
      {
        $min: {
          nextSyncAt: new Date(),
        },
      }
    );

    const actions = {
      new: "email_sent",

      reply: "email_replied",

      forward: "email_forwarded",
    };

    await auditBestEffort({
      accountId:
        operation.accountId,

      action:
        actions[operation.operation],

      resourceType: "message",

      resourceId: operation._id,
    });
  } catch (error) {
    if (isAuthorizationError(error)) {
      await markReauthorizationRequired(
        operation.accountId
      );
    }

    const code = safeErrorCode(error);

    let status = "failed";

    /*
      Before dispatch:
      Safe transient failures can be retried.

      After dispatch:
      Uncertain outcomes must never trigger
      automatic duplicate email sending.
    */

    if (requestDispatched) {
      status = [400, 401, 403, 404]
        .includes(statusOf(error))
        ? "failed"
        : "unknown";
    } else if (
      operation.attempts < 5 &&
      !isAuthorizationError(error) &&
      ![400, 401, 403, 404]
        .includes(statusOf(error))
    ) {
      status = "queued";
    }

    await Outbox.updateOne(
      {
        _id: operation._id,

        status: "sending",
      },
      {
        $set: {
          status,

          lastErrorCode: code,

          nextAttemptAt: new Date(
            Date.now() +
              Math.min(
                15 * 60 * 1000,

                30000 *
                  2 ** operation.attempts
              )
          ),
        },
      }
    );

    await auditBestEffort({
      accountId:
        operation.accountId,

      action: "email_send_failed",

      resourceType: "message",

      resourceId: operation._id,

      result: "failed",

      reasonCode: code,
    });
  }
}

/* =========================================================
   OUTBOX BACKGROUND WORKER
========================================================= */

async function runOutboxTick() {
  if (
    !config.enabled ||
    process.env.BHARAT_CONNECT_SEND_ENABLED !==
      "true" ||
    outboxRunning
  ) {
    return;
  }

  outboxRunning = true;

  try {
    /*
      Recover operations interrupted by
      server shutdown or process failure.

      Never resend an uncertain operation.
    */

    await Outbox.updateMany(
      {
        status: "sending",

        startedAt: {
          $lt: new Date(
            Date.now() -
              10 * 60 * 1000
          ),
        },
      },
      {
        $set: {
          status: "unknown",

          lastErrorCode:
            "SEND_CONFIRMATION_UNAVAILABLE",
        },
      }
    );

    const operation =
      await claimOperation();

    if (operation) {
      await processOperation(operation);
    }
  } finally {
    outboxRunning = false;
  }
}

/* =========================================================
   GET OUTGOING EMAIL STATUS
========================================================= */

async function getSendStatus(
  actor,
  operationId
) {
  const operation = await Outbox.findOne({
    _id: objectId(operationId),

    userId: actor._id,
  }).lean();

  if (!operation) {
    throw serviceError(
      404,
      "SEND_OPERATION_NOT_FOUND",
      "Send operation not found"
    );
  }

  return publicOperation(operation);
}

/* =========================================================
   RECONCILE UNCERTAIN SEND

   Search Gmail Sent using the exact
   Internet Message-ID.

   No additional email is sent.
========================================================= */

async function reconcileUnknownSend(
  actor,
  operationId
) {
  const operation = await Outbox.findOne({
    _id: objectId(operationId),

    userId: actor._id,

    status: "unknown",
  }).lean();

  if (!operation) {
    throw serviceError(
      404,
      "SEND_OPERATION_NOT_FOUND",
      "Unknown send operation not found"
    );
  }

  await assertOwnAccount(
    actor,
    operation.accountId
  );

  const { gmail } = await getGmailClient(
    operation.accountId
  );

  const identifier =
    operation.internetMessageId
      .replace(/^</, "")
      .replace(/>$/, "");

  const { data } =
    await gmail.users.messages.list(
      {
        userId: "me",

        q: `in:sent rfc822msgid:${identifier}`,

        maxResults: 5,
      },
      gmailRequestOptions
    );

  if (data.messages?.length !== 1) {
    return publicOperation(operation);
  }

  const candidate = data.messages[0];

  const response =
    await gmail.users.messages.get(
      {
        userId: "me",

        id: candidate.id,

        format: "metadata",

        metadataHeaders: [
          "Message-ID",
        ],
      },
      gmailRequestOptions
    );

  const actualIdentifier =
    (response.data.payload?.headers || [])
      .find(
        header =>
          header.name.toLowerCase() ===
          "message-id"
      )
      ?.value;

  if (
    actualIdentifier !==
      operation.internetMessageId ||

    !response.data.labelIds?.includes(
      "SENT"
    )
  ) {
    return publicOperation(operation);
  }

  const updated =
    await Outbox.findOneAndUpdate(
      {
        _id: operation._id,

        status: "unknown",
      },
      {
        $set: {
          status: "sent",

          gmailMessageId:
            candidate.id,

          gmailThreadId:
            candidate.threadId,

          sentAt: new Date(
            Number(
              response.data.internalDate
            )
          ),

          lastErrorCode: "",
        },

        $unset: {
          rawEncrypted: 1,
        },
      },
      {
        returnDocument: "after",
      }
    ).lean();

  return publicOperation(
    updated || operation
  );
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  queueEmail,

  runOutboxTick,

  getSendStatus,

  reconcileUnknownSend,
};