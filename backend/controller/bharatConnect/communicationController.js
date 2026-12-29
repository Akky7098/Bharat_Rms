const conversationService = require(
  "../../services/bharatConnect/conversationService"
);

const attachmentService = require(
  "../../services/bharatConnect/attachmentService"
);

const emailSendService = require(
  "../../services/bharatConnect/emailSendService"
);

const { config } = require(
  "../../services/bharatConnect/config"
);

const {
  asyncHandler,
  success,
  body,
  id,
  string,
  choice,
  view,
  pagination,
  emailArray,
  runLimited,
} = require("./controllerUtils");

/* =========================================================
   LIST MAILBOX
========================================================= */

const listMailbox = asyncHandler(async (req, res) => {
  const options = {
    view: view(req),

    search: string(req.query.search, "search", {
      max: 200,
    }),

    accountId: id(
      req.query.accountId,
      "accountId",
      true
    ),

    threadId: id(
      req.query.threadId,
      "threadId",
      true
    ),

    folder: choice(
      req.query.folder,
      "folder",
      [
        "all",
        "inbox",
        "sent",
        "unread",
        "archive",
        "spam",
        "trash",
        "drafts",
      ],
      "all"
    ),

    ...pagination(req),
  };

  const result = await runLimited(
    "mailbox_query",
    4,
    () =>
      conversationService.listMailbox(
        req.bharatActor,
        options
      )
  );

  return success(req, res, result);
});

/* =========================================================
   COMMUNICATION QUEUES

   review   => Unmapped customer communication
   other    => Newsletters and unrelated emails
   delivery => Delivery failure notifications

   Existing mailbox authorization is enforced.
========================================================= */

const listCommunicationQueue = asyncHandler(
  async (req, res) => {
    const options = {
      view: view(req),

      queue: choice(
        req.query.queue,
        "queue",
        [
          "review",
          "other",
          "delivery",
        ],
        "review"
      ),

      search: string(
        req.query.search,
        "search",
        {
          max: 200,
        }
      ),

      ...pagination(req),
    };

    const result = await runLimited(
      "mailbox_query",
      4,
      () =>
        conversationService.listCommunicationQueue(
          req.bharatActor,
          options
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   GET INDIVIDUAL EMAIL DETAILS

   Load full body and attachment metadata
   only when the user opens an email.
========================================================= */

const getEmailDetails = asyncHandler(
  async (req, res) => {
    const mailboxId = id(
      req.params.mailboxId,
      "mailboxId"
    );

    const selectedView = view(req);

    const result = await runLimited(
      "email_details",
      4,
      () =>
        conversationService.getEmailDetails(
          req.bharatActor,
          mailboxId,
          selectedView
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   GET ORIGINAL GMAIL THREAD
========================================================= */

const getThreadConversation = asyncHandler(
  async (req, res) => {
    const threadId = id(
      req.params.threadId,
      "threadId"
    );

    const options = {
      view: view(req),

      search: string(
        req.query.search,
        "search",
        {
          max: 200,
        }
      ),

      ...pagination(req),
    };

    const result = await runLimited(
      "mailbox_query",
      4,
      () =>
        conversationService.getThreadConversation(
          req.bharatActor,
          threadId,
          options
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   SEND / REPLY / FORWARD

   Email is queued in MongoDB.
   The outbox worker sends it through Gmail.

   Account ownership and sending permissions
   are validated by the service.
========================================================= */

const sendEmail = asyncHandler(async (req, res) => {
  const accountId = id(
    req.params.accountId,
    "accountId"
  );

  const input = body(req);

  const operation = choice(
    input.operation,
    "operation",
    [
      "new",
      "reply",
      "forward",
    ],
    "new"
  );

  const payload = {
    operation,

    mailboxId:
      operation === "new"
        ? null
        : id(
            input.mailboxId,
            "mailboxId"
          ),

    idempotencyKey: string(
      input.idempotencyKey,
      "idempotencyKey",
      {
        required: true,
        max: 100,
        trim: false,
      }
    ),

    to: emailArray(
      input.to,
      "to"
    ),

    cc: emailArray(
      input.cc,
      "cc"
    ),

    bcc: emailArray(
      input.bcc,
      "bcc"
    ),

    subject: string(
      input.subject,
      "subject",
      {
        max: 4000,
      }
    ),

    text: string(
      input.text,
      "text",
      {
        max: config.maxBodyBytes,
        trim: false,
      }
    ),
  };

  const files = Array.isArray(req.files)
    ? req.files
    : [];

  /*
    Never accept sender identity, OAuth tokens,
    account ownership or raw MIME from frontend.
  */

  const result = await runLimited(
    "email_composition",
    2,
    () =>
      emailSendService.queueEmail(
        req.bharatActor,
        accountId,
        payload,
        files
      )
  );

  const statusCode = [
    "queued",
    "sending",
  ].includes(result.status)
    ? 202
    : 200;

  return success(
    req,
    res,
    result,
    statusCode
  );
});

/* =========================================================
   GET EMAIL SEND STATUS
========================================================= */

const getSendStatus = asyncHandler(
  async (req, res) => {
    const operationId = id(
      req.params.operationId,
      "operationId"
    );

    const result =
      await emailSendService.getSendStatus(
        req.bharatActor,
        operationId
      );

    return success(req, res, result);
  }
);

/* =========================================================
   RECONCILE UNKNOWN EMAIL SEND

   Check Gmail Sent Mail.
   Never automatically resend an uncertain email.
========================================================= */

const reconcileUnknownSend = asyncHandler(
  async (req, res) => {
    const operationId = id(
      req.params.operationId,
      "operationId"
    );

    const result = await runLimited(
      "send_reconciliation",
      2,
      () =>
        emailSendService.reconcileUnknownSend(
          req.bharatActor,
          operationId
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   DOWNLOAD EMAIL ATTACHMENT

   Authenticated access only.
   No public attachment URLs.
========================================================= */

const downloadAttachment = asyncHandler(
  async (req, res) => {
    const attachmentId = id(
      req.params.attachmentId,
      "attachmentId"
    );

    const selectedView = view(req);

    const result = await runLimited(
      "attachment_download",
      2,
      () =>
        attachmentService.downloadAttachment(
          req.bharatActor,
          attachmentId,
          selectedView
        )
    );

    if (
      req.aborted ||
      res.destroyed
    ) {
      return;
    }

    /*
      Force safe attachment download.

      Do not directly render untrusted HTML,
      SVG or executable attachment content.
    */

    res.attachment(result.filename);

    res.set({
      "Content-Type":
        "application/octet-stream",

      "Content-Length":
        String(result.buffer.length),

      "X-Content-Type-Options":
        "nosniff",

      "Content-Security-Policy":
        "sandbox; default-src 'none'",

      "Cache-Control":
        "private, no-store",
    });

    return res
      .status(200)
      .send(result.buffer);
  }
);

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  listMailbox,
  listCommunicationQueue,
  getEmailDetails,
  getThreadConversation,

  sendEmail,
  getSendStatus,
  reconcileUnknownSend,

  downloadAttachment,
};