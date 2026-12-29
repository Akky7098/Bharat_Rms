"use strict";

const express = require("express");
const multer = require("multer");

const {
  protect,
} = require("../util/auth");

const accountController = require(
  "../controller/bharatConnect/accountController"
);

const customerController = require(
  "../controller/bharatConnect/customerController"
);

const communicationController = require(
  "../controller/bharatConnect/communicationController"
);

const chatComposerController = require(
  "../controller/bharatConnect/chatComposerController"
);

const intelligenceController = require(
  "../controller/bharatConnect/intelligenceController"
);

const {
  requestMetadata,
  authorize,
  superAdminOnly,
  success,
  id,
  rateLimit,
  errorHandler,
} = require(
  "../controller/bharatConnect/controllerUtils"
);

const {
  config,
} = require(
  "../services/bharatConnect/config"
);

const {
  serviceError,
} = require(
  "../services/bharatConnect/helpers"
);

const {
  assertOwnAccount,
} = require(
  "../services/bharatConnect/accessService"
);

const {
  streamUpdates,
} = require(
  "../services/bharatConnect/liveUpdateService"
);

const router = express.Router();

/* =========================================================
   GLOBAL SECURITY
========================================================= */

router.use(requestMetadata);

router.use(protect);

router.use(authorize);

router.use(
  rateLimit(
    "bharat_connect_general",

    180,

    60000
  )
);

/* =========================================================
   ENDPOINT RATE LIMITS
========================================================= */

const oauthRateLimit =
  rateLimit("gmail_oauth", 6, 60000);

const sendRateLimit =
  rateLimit("gmail_send", 12, 60000);

const downloadRateLimit =
  rateLimit("gmail_attachment", 20, 60000);

const reportRateLimit =
  rateLimit("communication_reports", 30, 60000);

const importRateLimit =
  rateLimit("customer_import", 30, 60000);

const writeRateLimit =
  rateLimit("customer_write", 40, 60000);

const liveRateLimit =
  rateLimit("communication_live", 15, 60000);

const composerRateLimit =
  rateLimit("chat_composer_context", 30, 60000);

/* =========================================================
   REQUEST CONCURRENCY CONTROL
========================================================= */

function requestSlot(maxConcurrent) {
  let active = 0;

  return (req, res, next) => {
    if (active >= maxConcurrent) {
      return next(
        serviceError(
          503,

          "BHARAT_CONNECT_BUSY",

          "Please retry shortly"
        )
      );
    }

    active++;

    let released = false;

    const release = () => {
      if (released) return;

      released = true;

      active = Math.max(
        0,

        active - 1
      );
    };

    res.once("finish", release);

    res.once("close", release);

    next();
  };
}

const sendRequestSlot =
  requestSlot(2);

const downloadRequestSlot =
  requestSlot(2);

const liveRequestSlot =
  requestSlot(30);

/* =========================================================
   OUTGOING ATTACHMENT UPLOAD
========================================================= */

const upload = multer({
  storage:
    multer.memoryStorage(),

  limits: {
    fileSize:
      config.maxOutgoingBytes,

    files: 10,

    fields: 12,

    fieldSize:
      config.maxBodyBytes,

    fieldNameSize: 64,

    parts: 24,

    headerPairs: 200,
  },
}).array("attachments", 10);

/* =========================================================
   VERIFY SENDING ACCOUNT BEFORE FILE UPLOAD
========================================================= */

async function authorizeSender(
  req,
  res,
  next
) {
  try {
    const accountId = id(
      req.params.accountId,

      "accountId"
    );

    await assertOwnAccount(
      req.bharatActor,

      accountId,

      {
        sending: true,
      }
    );

    return next();

  } catch (error) {
    return next(error);
  }
}

/* =========================================================
   OPTIONAL EMAIL ATTACHMENTS
========================================================= */

function parseEmailUpload(
  req,
  res,
  next
) {
  if (req.is("multipart/form-data")) {
    const lengthHeader =
      req.get("Content-Length");

    const length =
      Number(lengthHeader);

    if (
      !lengthHeader ||

      !Number.isSafeInteger(length) ||

      length <= 0
    ) {
      return next(
        serviceError(
          411,

          "CONTENT_LENGTH_REQUIRED",

          "Attachment uploads require a valid Content-Length"
        )
      );
    }

    if (length > 7 * 1024 * 1024) {
      return next(
        serviceError(
          413,

          "UPLOAD_TOO_LARGE",

          "The complete upload exceeds 7 MB"
        )
      );
    }

    return upload(req, res, next);
  }

  if (req.is("application/json")) {
    return next();
  }

  return next(
    serviceError(
      415,

      "UNSUPPORTED_CONTENT_TYPE",

      "Use application/json or multipart/form-data"
    )
  );
}

/* =========================================================
   MODULE HEALTH
========================================================= */

router.get("/health", (req, res) => {
  return success(req, res, {
    module: "bharat_connect",

    status: "available",

    role:
      req.bharatActor.role,

    availableViews:
      req.bharatActor.role === "super_admin"
        ? [
            "my_mailbox",
            "all_customers",
          ]
        : [
            "my_mailbox",
          ],
  });
});

/* =========================================================
   LIVE COMMUNICATION STREAM
========================================================= */

router.get(
  "/live",

  liveRateLimit,

  liveRequestSlot,

  streamUpdates
);

/* =========================================================
   GMAIL ACCOUNT MANAGEMENT
========================================================= */

router.get(
  "/accounts",

  accountController.listAccounts
);

router.post(
  "/accounts/oauth/start",

  oauthRateLimit,

  accountController.startOAuth
);

router.post(
  "/accounts/oauth/complete",

  oauthRateLimit,

  accountController.completeOAuth
);

router.post(
  "/accounts/:accountId/approve",

  superAdminOnly,

  writeRateLimit,

  accountController.approveAccount
);

router.post(
  "/accounts/:accountId/sync",

  writeRateLimit,

  accountController.setSyncPaused
);

router.post(
  "/accounts/:accountId/disconnect",

  oauthRateLimit,

  accountController.disconnectAccount
);

/* =========================================================
   CUSTOMERS
========================================================= */

router.get(
  "/customers",

  customerController.listCustomers
);

router.post(
  "/customers",

  superAdminOnly,

  writeRateLimit,

  customerController.createCustomer
);

router.get(
  "/customers/conversations",

  customerController.listActiveConversations
);

router.get(
  "/customers/unknown-contacts",

  customerController.listUnknownContacts
);

router.get(
  "/customers/erp-reviews",

  superAdminOnly,

  customerController.listIncrementalReviews
);

router.post(
  "/customers/import",

  superAdminOnly,

  importRateLimit,

  customerController.importCustomers
);

router.post(
  "/customers/rematch",

  superAdminOnly,

  importRateLimit,

  customerController.rematchCustomerMessages
);

/* =========================================================
   CUSTOMER CONVERSATIONS
========================================================= */

router.get(
  "/customers/:customerId/timeline",

  customerController.getCustomerTimeline
);

/* =========================================================
   CUSTOMER CHAT COMPOSER CONTEXT

   Authorized employees and Super Admin.

   Employee recipient access is restricted
   by the composer service.
========================================================= */

router.get(
  "/customers/:customerId/composer-context",

  composerRateLimit,

  chatComposerController.getComposerContext
);

/* =========================================================
   CUSTOMER CONTACTS

   Preserve Super Admin contact management.
========================================================= */

router.get(
  "/customers/:customerId/contacts",

  superAdminOnly,

  customerController.listCustomerContacts
);

router.post(
  "/customers/:customerId/contacts",

  superAdminOnly,

  writeRateLimit,

  customerController.addCustomerContact
);

router.post(
  "/contacts/:contactId/verify",

  superAdminOnly,

  writeRateLimit,

  customerController.verifyCustomerContact
);

router.post(
  "/customers/:customerId/domains/verify",

  superAdminOnly,

  writeRateLimit,

  customerController.verifyCustomerDomain
);

/* =========================================================
   CUSTOMER MAPPING
========================================================= */

router.post(
  "/messages/:mailboxId/submit-for-review",

  writeRateLimit,

  customerController.submitBusinessEmail
);

router.post(
  "/messages/:mailboxId/customer-mapping",

  superAdminOnly,

  writeRateLimit,

  customerController.confirmCustomerMapping
);

/* =========================================================
   EMAIL COMMUNICATION
========================================================= */

router.get(
  "/mailbox",

  communicationController.listMailbox
);

router.get(
  "/mailbox/queue",

  communicationController.listCommunicationQueue
);

router.get(
  "/messages/:mailboxId",

  communicationController.getEmailDetails
);

router.get(
  "/threads/:threadId",

  communicationController.getThreadConversation
);

/* =========================================================
   EXISTING ADVANCED EMAIL COMPOSER

   New email / Reply / Forward.

   Existing functionality remains unchanged.
========================================================= */

router.post(
  "/accounts/:accountId/send",

  sendRateLimit,

  sendRequestSlot,

  authorizeSender,

  parseEmailUpload,

  communicationController.sendEmail
);

/* =========================================================
   QUICK CUSTOMER CHAT MESSAGE

   1. Global sending permission
   2. Shared sending concurrency limit
   3. Sender account ownership
   4. Attachment upload limits
   5. Customer recipient authorization
   6. Existing encrypted email outbox
========================================================= */

router.post(
  "/customers/:customerId/accounts/:accountId/chat-send",

  sendRateLimit,

  chatComposerController.requireChatSendingEnabled,

  sendRequestSlot,

  authorizeSender,

  parseEmailUpload,

  chatComposerController.sendChatMessage
);

/* =========================================================
   EMAIL OUTBOX
========================================================= */

router.get(
  "/outbox/:operationId",

  communicationController.getSendStatus
);

router.post(
  "/outbox/:operationId/reconcile",

  sendRateLimit,

  communicationController.reconcileUnknownSend
);

/* =========================================================
   PRIVATE ATTACHMENTS
========================================================= */

router.get(
  "/attachments/:attachmentId/download",

  downloadRateLimit,

  downloadRequestSlot,

  communicationController.downloadAttachment
);

/* =========================================================
   DASHBOARD
========================================================= */

router.get(
  "/dashboard",

  reportRateLimit,

  intelligenceController.getDashboard
);

/* =========================================================
   FOLLOW-UPS
========================================================= */

router.get(
  "/follow-ups",

  intelligenceController.listFollowUps
);

router.post(
  "/follow-ups",

  writeRateLimit,

  intelligenceController.createFollowUp
);

router.patch(
  "/follow-ups/:followUpId/complete",

  writeRateLimit,

  intelligenceController.completeFollowUp
);

/* =========================================================
   REPORTS
========================================================= */

router.get(
  "/reports/overdue-customers",

  reportRateLimit,

  intelligenceController.getOverdueCustomerReport
);

router.get(
  "/reports/employees",

  superAdminOnly,

  reportRateLimit,

  intelligenceController.getEmployeeReport
);

/* =========================================================
   MODULE ERROR HANDLING
========================================================= */

router.use((req, res) => {
  return res.status(404).json({
    success: false,

    code:
      "BHARAT_CONNECT_ROUTE_NOT_FOUND",

    message:
      "Bharat Connect endpoint not found",

    requestId:
      req.bharatRequestId,
  });
});

router.use(errorHandler);

/* =========================================================
   EXPORT
========================================================= */

module.exports = router;