"use strict";

const {
  getChatComposerContext,
} = require(
  "../../services/bharatConnect/chatComposerService"
);

const {
  queueEmail,
} = require(
  "../../services/bharatConnect/emailSendService"
);

const {
  config,
} = require(
  "../../services/bharatConnect/config"
);

const {
  serviceError,
} = require(
  "../../services/bharatConnect/helpers"
);

const {
  asyncHandler,
  success,
  body,
  id,
  string,
  choice,
  emailArray,
  view,
  runLimited,
} = require("./controllerUtils");

/* =========================================================
   BHARAT CONNECT - CHAT COMPOSER CONTROLLER

   Prepare customer-specific communication.

   Reuse the existing email outbox and MIME composer.

   Never allow an employee to impersonate another
   employee's Gmail account.
========================================================= */

/* =========================================================
   GLOBAL EMAIL SENDING PERMISSION
========================================================= */

function assertSendingEnabled() {
  if (
    process.env.BHARAT_CONNECT_SEND_ENABLED !== "true"
  ) {
    throw serviceError(
      403,

      "SENDING_DISABLED",

      "Email sending is disabled pending approval."
    );
  }
}

/* =========================================================
   PREVENT ATTACHMENT UPLOAD WHEN SENDING IS DISABLED
========================================================= */

function requireChatSendingEnabled(
  req,
  res,
  next
) {
  try {
    assertSendingEnabled();

    return next();

  } catch (error) {
    return next(error);
  }
}

/* =========================================================
   LOAD CHAT COMPOSER CONTEXT

   Returns:
     - Customer
     - Own approved Gmail accounts
     - Customer recipient suggestions
     - Internal company CC directory
     - Attachment limits
     - Sending permissions
========================================================= */

const getComposerContext = asyncHandler(
  async (req, res) => {
    const customerId = id(
      req.params.customerId,

      "customerId"
    );

    const selectedView = view(req);

    const result = await runLimited(
      "chat_composer_context",

      2,

      () =>
        getChatComposerContext(
          req.bharatActor,

          customerId,

          selectedView
        )
    );

    return success(
      req,

      res,

      result
    );
  }
);

/* =========================================================
   SEND CUSTOMER CHAT MESSAGE

   A chat message becomes a normal email.

   Use the existing authorized outbox.

   New customer messages are independent emails.

   Existing Reply and Forward actions continue
   to use the original email endpoints.
========================================================= */

const sendChatMessage = asyncHandler(
  async (req, res) => {
    /* VERIFY GLOBAL SENDING PERMISSION */

    assertSendingEnabled();

    /* VALIDATE CUSTOMER AND ACCOUNT */

    const customerId = id(
      req.params.customerId,

      "customerId"
    );

    const accountId = id(
      req.params.accountId,

      "accountId"
    );

    const selectedView = view(req);

    const input = body(req);

    /* ===================================================
       CHAT COMPOSER CREATES NEW EMAILS

       Do not accept arbitrary reply or forward metadata.
    =================================================== */

    choice(
      input.operation,

      "operation",

      ["new"],

      "new"
    );

    if (
      input.mailboxId != null &&
      input.mailboxId !== ""
    ) {
      throw serviceError(
        400,

        "CHAT_NEW_EMAIL_ONLY",

        "Use Reply or Forward for existing email threads."
      );
    }

    /* BCC IS NOT SUPPORTED IN QUICK CHAT MODE */

    if (
      emailArray(
        input.bcc,

        "bcc"
      ).length
    ) {
      throw serviceError(
        400,

        "CHAT_BCC_UNSUPPORTED",

        "Chat messages support To and CC only."
      );
    }

    /* ===================================================
       VALIDATE EMAIL CONTENT
    =================================================== */

    const to = emailArray(
      input.to,

      "to"
    );

    const cc = emailArray(
      input.cc,

      "cc"
    );

    const subject = string(
      input.subject,

      "subject",

      {
        required: true,

        max: 4000,
      }
    );

    const text = string(
      input.text,

      "text",

      {
        max: config.maxBodyBytes,

        trim: false,
      }
    );

    const idempotencyKey = string(
      input.idempotencyKey,

      "idempotencyKey",

      {
        required: true,

        max: 100,

        trim: false,
      }
    );

    const files = Array.isArray(req.files)
      ? req.files
      : [];

    /* ===================================================
       CUSTOMER RECIPIENT IS REQUIRED

       Prevent messages from being accidentally
       sent only to internal CC recipients.
    =================================================== */

    if (!to.length) {
      throw serviceError(
        400,

        "CUSTOMER_RECIPIENT_REQUIRED",

        "Select at least one customer recipient."
      );
    }

    /* MESSAGE OR ATTACHMENT REQUIRED */

    if (
      !text.trim() &&
      !files.length
    ) {
      throw serviceError(
        400,

        "MESSAGE_REQUIRED",

        "Enter a message or attach a file."
      );
    }

    /* RECIPIENT LIMIT */

    if (
      to.length + cc.length > 50
    ) {
      throw serviceError(
        400,

        "TOO_MANY_RECIPIENTS",

        "Maximum 50 recipients allowed."
      );
    }

    /* ===================================================
       VALIDATE CURRENT COMPOSER AUTHORIZATION

       Never trust recipient suggestions submitted
       by the browser without validating again.
    =================================================== */

    const result = await runLimited(
      "email_composition",

      2,

      async () => {
        const context = await runLimited(
          "chat_composer_context",

          2,

          () =>
            getChatComposerContext(
              req.bharatActor,

              customerId,

              selectedView
            )
        );

        /* VERIFY SENDER OWNERSHIP */

        const sender = context.senders.find(
          item =>
            String(item.accountId) === accountId
        );

        if (
          !context.sendingEnabled ||
          !sender?.canSend
        ) {
          throw serviceError(
            403,

            "SENDER_NOT_AUTHORIZED",

            "Select your own approved Gmail account with sending permission."
          );
        }

        /* =================================================
           CUSTOMER TO RECIPIENTS
        ================================================= */

        const allowedTo = new Set(
          context.recipients.map(
            item => item.email
          )
        );

        if (
          to.some(
            email => !allowedTo.has(email)
          )
        ) {
          throw serviceError(
            403,

            "CUSTOMER_RECIPIENT_NOT_AUTHORIZED",

            "Select a current recipient from this customer's recipient list."
          );
        }

        /* =================================================
           INTERNAL CC RECIPIENTS
        ================================================= */

        const allowedCc = new Set(
          context.ccDirectory.map(
            item => item.email
          )
        );

        if (
          cc.some(
            email => !allowedCc.has(email)
          )
        ) {
          throw serviceError(
            403,

            "CC_RECIPIENT_NOT_AUTHORIZED",

            "Select CC addresses from the company directory."
          );
        }

        /* =================================================
           QUEUE EMAIL

           Reuse existing:
             - Account authorization
             - Idempotency protection
             - MIME email composition
             - Attachment validation
             - Encrypted outbox storage
             - Gmail delivery worker
        ================================================= */

        return queueEmail(
          req.bharatActor,

          accountId,

          {
            operation: "new",

            mailboxId: null,

            idempotencyKey,

            to,

            cc,

            bcc: [],

            subject,

            text,
          },

          files
        );
      }
    );

    /* ===================================================
       QUEUED EMAIL IS NOT YET A SENT EMAIL
    =================================================== */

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
  }
);

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  getComposerContext,

  requireChatSendingEnabled,

  sendChatMessage,
};