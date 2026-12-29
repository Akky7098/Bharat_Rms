"use strict";

const customerIdentityService = require(
  "../../services/bharatConnect/customerIdentityService"
);

const customerImportService = require(
  "../../services/bharatConnect/customerImportService"
);

const customerMatchingService = require(
  "../../services/bharatConnect/customerMatchingService"
);

const conversationService = require(
  "../../services/bharatConnect/conversationService"
);

const {
  COMMUNICATION_CATEGORIES,
} = require(
  "../../services/bharatConnect/communicationCategoryService"
);

const {
  asyncHandler,
  success,
  body,
  id,
  string,
  choice,
  boolean,
  integer,
  view,
  pagination,
  email,
  runLimited,
} = require("./controllerUtils");

/* =========================================================
   CUSTOMER DIRECTORY

   Maximum 100 customer summaries per page.
========================================================= */

const listCustomers = asyncHandler(async (req, res) => {
  const options = {
    view: view(req),

    search: string(req.query.search, "search", {
      max: 100,
    }),

    afterId: id(
      req.query.afterId,
      "afterId",
      true
    ),

    limit: integer(
      req.query.limit,
      "limit",
      {
        min: 1,
        max: 100,
        fallback: 25,
      }
    ),
  };

  const result = await runLimited(
    "customer_query",
    4,
    () =>
      conversationService.listCustomers(
        req.bharatActor,
        options
      )
  );

  return success(req, res, result);
});

/* =========================================================
   ACTIVE CUSTOMER CONVERSATIONS

   Maximum 100 customer conversations per page.

   Only customer summaries are loaded.
   Individual email histories are loaded on demand.
========================================================= */

const listActiveConversations = asyncHandler(
  async (req, res) => {
    const options = {
      view: view(req),

      search: string(
        req.query.search,
        "search",
        { max: 100 }
      ),

      unreadOnly: boolean(
        req.query.unreadOnly,
        "unreadOnly",
        false
      ),

      cursor: string(
        req.query.cursor,
        "cursor",
        {
          max: 512,
          fallback: null,
        }
      ),

      limit: integer(
        req.query.limit,
        "limit",
        {
          min: 1,
          max: 100,
          fallback: 25,
        }
      ),
    };

    const result = await runLimited(
      "customer_query",
      4,
      () =>
        conversationService.listActiveConversations(
          req.bharatActor,
          options
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   CUSTOMER-WISE COMMUNICATION TIMELINE

   Supports:
   - Authorized mailbox access
   - Historical communication
   - Search
   - Communication category filters
   - Cursor pagination

   Existing email pagination limits remain unchanged.
========================================================= */

const getCustomerTimeline = asyncHandler(
  async (req, res) => {
    const customerId = id(
      req.params.customerId,
      "customerId"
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

      category: choice(
        req.query.category,
        "category",
        COMMUNICATION_CATEGORIES,
        "all"
      ),

      ...pagination(req),
    };

    const result = await runLimited(
      "customer_query",
      4,
      () =>
        conversationService.getCustomerTimeline(
          req.bharatActor,
          customerId,
          options
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   UNKNOWN CUSTOMER CONTACTS
========================================================= */

const listUnknownContacts = asyncHandler(
  async (req, res) => {
    const afterEmail = string(
      req.query.afterEmail,
      "afterEmail",
      { max: 320 }
    );

    const options = {
      view: view(req),

      afterEmail: afterEmail
        ? email(afterEmail, "afterEmail")
        : "",

      limit: integer(
        req.query.limit,
        "limit"
      ),
    };

    const result = await runLimited(
      "customer_query",
      4,
      () =>
        customerMatchingService.listUnknownContacts(
          req.bharatActor,
          options
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   CREATE CUSTOMER
========================================================= */

const createCustomer = asyncHandler(
  async (req, res) => {
    const input = body(req);

    const customer =
      await customerIdentityService.createCustomer(
        req.bharatActor,
        {
          companyName: string(
            input.companyName,
            "companyName",
            {
              required: true,
              max: 500,
            }
          ),
        }
      );

    return success(req, res, customer, 201);
  }
);

/* =========================================================
   ADD CUSTOMER CONTACT
========================================================= */

const addCustomerContact = asyncHandler(
  async (req, res) => {
    const customerId = id(
      req.params.customerId,
      "customerId"
    );

    const input = body(req);

    const contact =
      await customerIdentityService.addContact(
        req.bharatActor,
        customerId,
        {
          emailAddress: email(
            input.emailAddress,
            "emailAddress"
          ),

          contactName: string(
            input.contactName,
            "contactName",
            { max: 300 }
          ),

          department: choice(
            input.department,
            "department",
            [
              "purchase",
              "accounts",
              "quality",
              "stores",
              "production",
              "management",
              "logistics",
              "sales",
              "other",
              "unknown",
            ],
            "unknown"
          ),
        }
      );

    return success(req, res, contact, 200);
  }
);

/* =========================================================
   CUSTOMER CONTACT LIST
========================================================= */

const listCustomerContacts = asyncHandler(
  async (req, res) => {
    const customerId = id(
      req.params.customerId,
      "customerId"
    );

    const limit = integer(
      req.query.limit,
      "limit"
    );

    const contacts =
      await customerIdentityService.listContacts(
        req.bharatActor,
        customerId,
        limit
      );

    return success(req, res, contacts);
  }
);

/* =========================================================
   VERIFY CUSTOMER CONTACT

   Enables verified exact-email matching.
========================================================= */

const verifyCustomerContact = asyncHandler(
  async (req, res) => {
    const contactId = id(
      req.params.contactId,
      "contactId"
    );

    const contact = await runLimited(
      "customer_identity_job",
      1,
      () =>
        customerIdentityService.verifyContact(
          req.bharatActor,
          contactId
        )
    );

    return success(req, res, contact);
  }
);

/* =========================================================
   VERIFY COMPANY EMAIL DOMAIN
========================================================= */

const verifyCustomerDomain = asyncHandler(
  async (req, res) => {
    const customerId = id(
      req.params.customerId,
      "customerId"
    );

    const input = body(req);

    const domain = string(
      input.domain,
      "domain",
      {
        required: true,
        max: 253,
      }
    );

    const customer = await runLimited(
      "customer_identity_job",
      1,
      () =>
        customerIdentityService.verifyDomain(
          req.bharatActor,
          customerId,
          domain
        )
    );

    return success(req, res, customer);
  }
);

/* =========================================================
   IMPORT CUSTOMERS FROM RMS

   Existing dry-run protection and batch limits
   remain unchanged.
========================================================= */

const importCustomers = asyncHandler(
  async (req, res) => {
    const input = body(req);

    const options = {
      source: choice(
        input.source,
        "source",
        [
          "sales_order",
          "enquiry",
          "cold_call",
        ]
      ),

      afterId: id(
        input.afterId,
        "afterId",
        true
      ),

      limit: integer(
        input.limit,
        "limit",
        {
          min: 1,
          max: 25,
          fallback: 25,
        }
      ),

      dryRun: boolean(
        input.dryRun,
        "dryRun",
        true
      ),
    };

    const result = await runLimited(
      "customer_identity_job",
      1,
      () =>
        customerImportService.importCustomerBatch(
          req.bharatActor,
          options
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   REMATCH EXISTING HISTORICAL EMAILS
========================================================= */

const rematchCustomerMessages = asyncHandler(
  async (req, res) => {
    const input = body(req);

    const matchedEmail = string(
      input.matchedEmail,
      "matchedEmail",
      { max: 320 }
    );

    const options = {
      accountId: id(
        input.accountId,
        "accountId"
      ),

      afterId: id(
        input.afterId,
        "afterId",
        true
      ),

      matchedEmail: matchedEmail
        ? email(
            matchedEmail,
            "matchedEmail"
          )
        : null,
    };

    const result = await runLimited(
      "customer_identity_job",
      1,
      () =>
        customerMatchingService.rematchCustomerMessages(
          req.bharatActor,
          options
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   SUBMIT BUSINESS EMAIL FOR CUSTOMER MAPPING REVIEW
========================================================= */

const submitBusinessEmail = asyncHandler(
  async (req, res) => {
    const mailboxId = id(
      req.params.mailboxId,
      "mailboxId"
    );

    const input = body(req);

    const customerId = id(
      input.customerId,
      "customerId",
      true
    );

    const result =
      await customerMatchingService.submitBusinessEmailForReview(
        req.bharatActor,
        mailboxId,
        customerId
      );

    return success(req, res, result);
  }
);

/* =========================================================
   SUPER ADMIN CONFIRMS CUSTOMER MAPPING
========================================================= */

const confirmCustomerMapping = asyncHandler(
  async (req, res) => {
    const mailboxId = id(
      req.params.mailboxId,
      "mailboxId"
    );

    const input = body(req);

    const customerId = id(
      input.customerId,
      "customerId"
    );

    const result = await runLimited(
      "customer_identity_job",
      1,
      () =>
        customerMatchingService.confirmCustomerMapping(
          req.bharatActor,
          mailboxId,
          customerId
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   INCREMENTAL ERP CUSTOMER REVIEWS
========================================================= */

const listIncrementalReviews = asyncHandler(
  async (req, res) => {
    const result = await runLimited(
      "customer_query",
      4,
      () =>
        customerImportService.listIncrementalReviews(
          req.bharatActor
        )
    );

    return success(req, res, result);
  }
);

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  listIncrementalReviews,

  listCustomers,
  listActiveConversations,
  getCustomerTimeline,
  listUnknownContacts,

  createCustomer,
  addCustomerContact,
  listCustomerContacts,
  verifyCustomerContact,
  verifyCustomerDomain,

  importCustomers,
  rematchCustomerMessages,

  submitBusinessEmail,
  confirmCustomerMapping,
};