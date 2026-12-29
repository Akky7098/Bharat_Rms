"use strict";

const {
  Account,
  Customer,
  Contact,
  CustomerLink,
  Mailbox,
  Message,
} = require("./models");

const { config } = require("./config");

const {
  assertCustomerAccess,
  getMailboxFilter,
} = require("./accessService");

const {
  getInternalEmails,
} = require("./customerMatchingService");

const {
  objectId,
  normalizeEmail,
  validEmail,
  emailDomain,
  serviceError,
} = require("./helpers");

/* =========================================================
   BHARAT CONNECT - CHAT COMPOSER

   Read-only composer preparation.

   Does not download Gmail messages.
   Does not send email.
   Does not modify synchronization checkpoints.
   Does not modify customer mappings.
========================================================= */

const MAX_RECIPIENTS = 50;

const RECENT_LINK_LIMIT = 200;

const MAX_CC_SUGGESTIONS = 100;

/* =========================================================
   CONFIGURED INTERNAL EMAIL ADDRESSES
========================================================= */

function configuredAddresses() {
  return String(
    process.env.BHARAT_CONNECT_INTERNAL_EMAILS || ""
  )
    .split(",")
    .map(normalizeEmail)
    .filter(validEmail);
}

/* =========================================================
   AUTHORIZED COMPANY DOMAINS
========================================================= */

function companyDomains() {
  return new Set([
    "bharatspecialsteels.com",

    ...String(
      process.env.BHARAT_CONNECT_INTERNAL_DOMAINS || ""
    )
      .split(",")
      .map(value =>
        value.trim().toLowerCase()
      )
      .filter(Boolean),
  ]);
}

function isCompanyAddress(email, domains) {
  return (
    validEmail(email) &&
    domains.has(emailDomain(email))
  );
}

/* =========================================================
   FIND RECENT CUSTOMER RECIPIENTS

   Only consider confirmed customer associations
   from mailboxes the current user may access.

   Incoming email: actual sender.
   Outgoing email: actual To recipient.

   Do not suggest unrelated CC or BCC addresses.
========================================================= */

async function listRecentCustomerAddresses(
  customerId,
  scope
) {
  const rows = await CustomerLink.aggregate([
    {
      $match: {
        customerId,

        matchStatus: "confirmed",

        matchedEmail: {
          $type: "string",
          $ne: "",
        },
      },
    },

    /* AUTHORIZED MAILBOX COPIES */

    {
      $lookup: {
        from: Mailbox.collection.name,

        localField: "mailboxId",

        foreignField: "_id",

        pipeline: [
          {
            $match: {
              $and: [
                scope,

                {
                  visibility: "business",

                  syncStatus: "active",

                  isDraft: false,

                  isSpam: false,

                  isTrash: false,

                  direction: {
                    $in: [
                      "incoming",
                      "outgoing",
                    ],
                  },
                },
              ],
            },
          },

          {
            $project: {
              messageId: 1,

              direction: 1,

              internalDate: 1,
            },
          },
        ],

        as: "mailbox",
      },
    },

    {
      $unwind: "$mailbox",
    },

    {
      $sort: {
        "mailbox.internalDate": -1,

        _id: -1,
      },
    },

    /*
      Keep the recipient suggestion query bounded.

      No need to scan message bodies or download
      attachments from Gmail.
    */

    {
      $limit: RECENT_LINK_LIMIT,
    },

    /* VERIFY ACTUAL MESSAGE PARTICIPANT */

    {
      $lookup: {
        from: Message.collection.name,

        localField: "mailbox.messageId",

        foreignField: "_id",

        let: {
          address: "$matchedEmail",

          direction: "$mailbox.direction",
        },

        pipeline: [
          {
            $match: {
              $expr: {
                $or: [
                  {
                    $and: [
                      {
                        $eq: [
                          "$$direction",
                          "incoming",
                        ],
                      },

                      {
                        $eq: [
                          "$from.email",
                          "$$address",
                        ],
                      },
                    ],
                  },

                  {
                    $and: [
                      {
                        $eq: [
                          "$$direction",
                          "outgoing",
                        ],
                      },

                      {
                        $in: [
                          "$$address",

                          {
                            $ifNull: [
                              "$to.email",
                              [],
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          },

          {
            $project: {
              _id: 1,
            },
          },
        ],

        as: "participant",
      },
    },

    {
      $match: {
        "participant.0": {
          $exists: true,
        },
      },
    },

    /* REMOVE DUPLICATE ADDRESSES */

    {
      $group: {
        _id: "$matchedEmail",

        lastSeenAt: {
          $max: "$mailbox.internalDate",
        },
      },
    },

    {
      $sort: {
        lastSeenAt: -1,

        _id: 1,
      },
    },

    {
      $limit: MAX_RECIPIENTS,
    },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  return rows
    .map(row => normalizeEmail(row._id))
    .filter(validEmail);
}

/* =========================================================
   PREPARE CHAT COMPOSER CONTEXT
========================================================= */

async function getChatComposerContext(
  actor,
  customerId,
  view = "my_mailbox"
) {
  const id = objectId(customerId);

  /* VERIFY CUSTOMER ACCESS */

  await assertCustomerAccess(
    actor,
    id,
    view
  );

  const scope = await getMailboxFilter(
    actor,
    view
  );

  /* LOAD CUSTOMER */

  const customer = await Customer.findOne({
    _id: id,

    status: "active",
  })
    .select("_id companyName")
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  if (!customer) {
    throw serviceError(
      404,

      "CUSTOMER_NOT_FOUND",

      "Customer not found"
    );
  }

  const isManagement =
    actor.role === "super_admin" &&
    view === "all_customers";

  /* =======================================================
     LOAD AUTHORIZED COMPOSER DATA
  ======================================================= */

  const [
    recentAddresses,

    internalAddresses,

    ownedAccounts,

    companyAccounts,
  ] = await Promise.all([
    listRecentCustomerAddresses(
      id,
      scope
    ),

    getInternalEmails(),

    /*
      Super Admin must also use their own
      approved Gmail account for sending.
    */

    Account.find({
      userId: actor._id,

      provider: "gmail",

      connectionStatus: "connected",

      businessUseApproved: true,

      syncEnabled: true,
    })
      .select(
        "_id emailAddress displayName sendEnabled"
      )
      .sort({
        emailAddress: 1,
      })
      .limit(50)
      .maxTimeMS(config.mongoTimeoutMs)
      .lean(),

    /*
      Company directory for CC suggestions.

      Return address and display name only.
      Do not return tokens, user IDs or mailbox data.
    */

    Account.find({
      provider: "gmail",

      connectionStatus: "connected",

      businessUseApproved: true,
    })
      .select("emailAddress displayName")
      .sort({
        emailAddress: 1,
      })
      .limit(MAX_CC_SUGGESTIONS)
      .maxTimeMS(config.mongoTimeoutMs)
      .lean(),
  ]);

  /* =======================================================
     SEPARATE INTERNAL AND EXTERNAL IDENTITIES
  ======================================================= */

  const domains = companyDomains();

  const isExternal = email =>
    validEmail(email) &&
    !internalAddresses.has(email) &&
    !isCompanyAddress(email, domains);

  const recentExternal =
    recentAddresses.filter(isExternal);

  /* =======================================================
     VERIFIED CUSTOMER CONTACTS

     Super Admin: verified customer directory.

     Employee: verified contacts from their
     authorized customer communication.
  ======================================================= */

  const verifiedContacts = await Contact.find({
    customerId: id,

    status: "active",

    verificationStatus: "verified",

    ...(isManagement
      ? {}
      : {
          emailAddress: {
            $in: recentExternal,
          },
        }),
  })
    .select(
      "emailAddress contactName department"
    )
    .sort({
      contactName: 1,

      emailAddress: 1,
    })
    .limit(MAX_RECIPIENTS)
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  /* =======================================================
     BUILD CUSTOMER RECIPIENT SUGGESTIONS
  ======================================================= */

  const recipients = new Map();

  for (const contact of verifiedContacts) {
    const email = normalizeEmail(
      contact.emailAddress
    );

    /*
      Never include internal company addresses
      as external customer recipients.
    */

    if (!isExternal(email)) {
      continue;
    }

    recipients.set(email, {
      email,

      name:
        contact.contactName ||
        email,

      department:
        contact.department ||
        "",

      verified: true,

      source: "verified_contact",
    });
  }

  /* PREVIOUSLY COMMUNICATED CUSTOMER ADDRESSES */

  for (const email of recentExternal) {
    if (recipients.has(email)) {
      continue;
    }

    recipients.set(email, {
      email,

      name: email,

      department: "",

      verified: false,

      source: "recent_customer_email",
    });
  }

  const recipientList = Array.from(
    recipients.values()
  ).slice(0, MAX_RECIPIENTS);

  /* =======================================================
     BUILD INTERNAL @MENTION DIRECTORY

     Example:
       @info    -> info@bharatspecialsteels.com
       @finance -> finance@bharatspecialsteels.com
       @bdm     -> bdm@bharatspecialsteels.com

     Only configured company-domain addresses.
  ======================================================= */

  const cc = new Map();

  /* CONFIGURED INTERNAL EMAILS */

  for (const email of configuredAddresses()) {
    if (!isCompanyAddress(email, domains)) {
      continue;
    }

    const alias = email.split("@")[0];

    cc.set(email, {
      email,

      name: alias,

      alias,
    });
  }

  /* APPROVED COMPANY GMAIL ACCOUNTS */

  for (const account of companyAccounts) {
    const email = normalizeEmail(
      account.emailAddress
    );

    if (!isCompanyAddress(email, domains)) {
      continue;
    }

    const alias = email.split("@")[0];

    cc.set(email, {
      email,

      name:
        account.displayName ||
        alias,

      alias,
    });
  }

  /* =======================================================
     AVAILABLE SENDING ACCOUNTS

     Keep synchronization and sending permissions
     independent.
  ======================================================= */

  const sendingEnabled =
    process.env.BHARAT_CONNECT_SEND_ENABLED === "true";

  const senders = ownedAccounts
    .map(account => ({
      accountId: account._id,

      email: normalizeEmail(
        account.emailAddress
      ),

      name:
        account.displayName ||
        account.emailAddress,

      canSend:
        sendingEnabled &&
        account.sendEnabled === true,
    }))
    .filter(sender =>
      validEmail(sender.email)
    );

  /* =======================================================
     RESPONSE

     Auto-select a recipient only when there is
     exactly one verified recipient.

     Multiple recipients require user selection.
  ======================================================= */

  return {
    customer: {
      _id: customer._id,

      companyName:
        customer.companyName,
    },

    senders,

    recipients: recipientList,

    ccDirectory: Array.from(
      cc.values()
    )
      .sort((a, b) =>
        a.email.localeCompare(b.email)
      )
      .slice(0, MAX_CC_SUGGESTIONS),

    suggestedSenderId:
      senders.length === 1
        ? senders[0].accountId
        : null,

    suggestedTo:
      recipientList.length === 1 &&
      recipientList[0].verified
        ? recipientList[0].email
        : null,

    sendingEnabled,

    limits: {
      maxAttachments: 10,

      maxAttachmentBytes:
        config.maxOutgoingBytes,

      maxBodyBytes:
        config.maxBodyBytes,
    },
  };
}

/* =========================================================
   EXPORT
========================================================= */

module.exports = {
  getChatComposerContext,
};