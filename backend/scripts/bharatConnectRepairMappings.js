"use strict";

require("dotenv").config();

const mongoose = require("mongoose");

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

const {
  Customer,
  Contact,
  CustomerLink,
  Mailbox,
  Message,
  FollowUp,
} = require("../services/bharatConnect/models");

const {
  MATCHING_RULE_VERSION,
  getInternalEmails,
  getInternalDomains,
  isInternalEmail,
  getRelevantEmails,
} = require("../services/bharatConnect/customerMatchingService");

const {
  normalizeEmail,
} = require("../services/bharatConnect/helpers");

const APPLY = process.argv.includes("--apply");

const REPAIR_PREFIX = "INTERNAL_IDENTITY_REPAIR";

const MAX_QUERY_TIME = 30000;

/* =========================================================
   SAFETY VALIDATION
========================================================= */

function validateConfiguration() {
  const expectedDb = String(
    process.env.BHARAT_CONNECT_TEST_DB_NAME || ""
  ).trim();

  if (!expectedDb) {
    throw new Error("EXPECTED_DATABASE_REQUIRED");
  }

  if (
    process.env.BHARAT_CONNECT_SEND_ENABLED !== "false" ||
    process.env.ENABLE_BACKGROUND_JOBS !== "false"
  ) {
    throw new Error("UNSAFE_REPAIR_CONFIGURATION");
  }

  if (
    APPLY &&
    process.env.BHARAT_CONNECT_CONFIRM_MAPPING_REPAIR !== "true"
  ) {
    throw new Error("REPAIR_CONFIRMATION_REQUIRED");
  }

  return expectedDb;
}

/* =========================================================
   IDENTIFY INTERNAL CUSTOMER CONTACTS
========================================================= */

async function identifyInternalContacts(internalEmails) {
  const domains = [...getInternalDomains()];

  const filter = {
    $or: [
      {
        emailAddress: {
          $in: [...internalEmails],
        },
      },

      {
        emailDomain: {
          $in: domains,
        },
      },
    ],
  };

  const contacts = await Contact.find(filter)
    .select("_id customerId verificationStatus status")
    .maxTimeMS(MAX_QUERY_TIME)
    .lean();

  const verified = contacts.filter(
    contact =>
      contact.status === "active" &&
      contact.verificationStatus === "verified"
  );

  return {
    contacts,

    verified,

    contactIds: new Set(
      contacts.map(contact => String(contact._id))
    ),
  };
}

/* =========================================================
   IDENTIFY PROVABLY INCORRECT ASSOCIATIONS

   Do not guess using message content or company names.
========================================================= */

function evaluateLink(
  link,
  internalEmails,
  internalContactIds
) {
  const mailbox = link.mailbox;
  const message = link.message;

  if (!mailbox) return null;

  const manual = (
    link.matchedBy === "user" &&
    link.matchMethod === "manual"
  );

  const relevantEmails = getRelevantEmails(
    mailbox,
    message
  );

  const externalEmails = relevantEmails.filter(
    email => !isInternalEmail(email, internalEmails)
  );

  const internalOnly = (
    relevantEmails.length > 0 &&
    externalEmails.length === 0
  );

  if (internalOnly) {
    return {
      status: manual
        ? "suggested"
        : "rejected",

      reason:
        `${REPAIR_PREFIX}: Internal-only communication`,
    };
  }

  if (!manual) {
    const matchedEmail = normalizeEmail(
      link.matchedEmail
    );

    const internalMatch = (
      isInternalEmail(matchedEmail, internalEmails) ||

      (
        link.contactId &&
        internalContactIds.has(String(link.contactId))
      )
    );

    if (internalMatch) {
      return {
        status: "rejected",

        reason:
          `${REPAIR_PREFIX}: Internal customer identity`,
      };
    }

    /*
      The stored matched address must be an actual
      eligible participant in this individual email.
    */

    if (
      ["exact_email", "verified_domain"].includes(
        link.matchMethod
      ) &&

      matchedEmail &&

      relevantEmails.length > 0 &&

      !relevantEmails.includes(matchedEmail)
    ) {
      return {
        status: "suggested",

        reason:
          `${REPAIR_PREFIX}: Matched address is not an email participant`,
      };
    }
  }

  return null;
}

/* =========================================================
   REBUILD CUSTOMER COMMUNICATION DATES

   Use remaining confirmed associations only.
========================================================= */

async function rebuildCustomerDates(customerId) {
  const result = await CustomerLink.aggregate([
    {
      $match: {
        customerId,

        matchStatus: "confirmed",
      },
    },

    {
      $lookup: {
        from: Mailbox.collection.name,

        localField: "mailboxId",

        foreignField: "_id",

        pipeline: [
          {
            $match: {
              syncStatus: "active",

              visibility: "business",

              isDraft: false,

              isSpam: false,

              isTrash: false,
            },
          },

          {
            $project: {
              internalDate: 1,
              direction: 1,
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
      $group: {
        _id: null,

        lastCommunicationAt: {
          $max: "$mailbox.internalDate",
        },

        lastIncomingEmailAt: {
          $max: {
            $cond: [
              {
                $eq: [
                  "$mailbox.direction",
                  "incoming",
                ],
              },

              "$mailbox.internalDate",

              null,
            ],
          },
        },

        lastOutgoingEmailAt: {
          $max: {
            $cond: [
              {
                $eq: [
                  "$mailbox.direction",
                  "outgoing",
                ],
              },

              "$mailbox.internalDate",

              null,
            ],
          },
        },
      },
    },
  ]).option({
    maxTimeMS: MAX_QUERY_TIME,
  });

  const dates = result[0] || {};

  await Customer.updateOne(
    {
      _id: customerId,
    },
    {
      $set: {
        lastCommunicationAt:
          dates.lastCommunicationAt || null,

        lastIncomingEmailAt:
          dates.lastIncomingEmailAt || null,

        lastOutgoingEmailAt:
          dates.lastOutgoingEmailAt || null,
      },
    }
  );
}

/* =========================================================
   MAIN REPAIR
========================================================= */

async function main() {
  const expectedDb = validateConfiguration();

  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,

    autoCreate: false,

    serverSelectionTimeoutMS: 10000,
  });

  if (
    mongoose.connection.readyState !== 1 ||
    mongoose.connection.name !== expectedDb
  ) {
    throw new Error("UNEXPECTED_DATABASE");
  }

  console.log("Database:", mongoose.connection.name);

  console.log(
    "Mode:",
    APPLY ? "APPLY" : "PREVIEW"
  );

  const internalEmails = await getInternalEmails();

  const internalContacts =
    await identifyInternalContacts(internalEmails);

  const stats = {
    internalAddresses: internalEmails.size,

    internalContactsFound:
      internalContacts.contacts.length,

    incorrectlyVerifiedContacts:
      internalContacts.verified.length,

    contactsQuarantined: 0,

    linksScanned: 0,

    incorrectConfirmedLinks: 0,

    incorrectSuggestedLinks: 0,

    previouslyRepairedLinks: 0,

    linksRejected: 0,

    linksReturnedForReview: 0,

    mailboxVisibilityUpdated: 0,

    automaticFollowUpsCorrected: 0,

    customersRecalculated: 0,
  };

  const affectedMailboxes = new Map();
  const affectedCustomers = new Map();

  const samples = [];

  /* -------------------------------------------------------
     QUARANTINE INCORRECT INTERNAL CONTACTS

     Preserve contact documents and historical metadata.
  ------------------------------------------------------- */

  if (APPLY && internalContacts.verified.length) {
    const result = await Contact.updateMany(
      {
        _id: {
          $in: internalContacts.verified.map(
            contact => contact._id
          ),
        },

        status: "active",

        verificationStatus: "verified",
      },

      {
        $set: {
          verificationStatus: "needs_review",
        },
      }
    );

    stats.contactsQuarantined =
      result.modifiedCount || 0;
  }

  /* -------------------------------------------------------
     INSPECT EXISTING CUSTOMER ASSOCIATIONS

     Use metadata and real message participants only.
     No Gmail requests are performed.
  ------------------------------------------------------- */

  const cursor = CustomerLink.aggregate([
    {
      $match: {
        $or: [
          {
            matchStatus: {
              $in: ["confirmed", "suggested"],
            },
          },

          {
            reason: {
              $regex: `^${REPAIR_PREFIX}:`,
            },
          },
        ],
      },
    },

    {
      $sort: {
        _id: 1,
      },
    },

    {
      $lookup: {
        from: Mailbox.collection.name,

        localField: "mailboxId",

        foreignField: "_id",

        pipeline: [
          {
            $project: {
              _id: 1,

              messageId: 1,

              threadId: 1,

              accountId: 1,

              direction: 1,

              visibility: 1,

              syncStatus: 1,

              bcc: 1,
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
      $lookup: {
        from: Message.collection.name,

        localField: "mailbox.messageId",

        foreignField: "_id",

        pipeline: [
          {
            $project: {
              from: 1,
              to: 1,
              cc: 1,
              messageType: 1,
            },
          },
        ],

        as: "message",
      },
    },

    {
      $unwind: {
        path: "$message",

        preserveNullAndEmptyArrays: true,
      },
    },
  ])
    .option({
      maxTimeMS: MAX_QUERY_TIME,
    })
    .cursor({
      batchSize: 50,
    });

  try {
    for await (const link of cursor) {
      stats.linksScanned++;

      const decision = evaluateLink(
        link,

        internalEmails,

        internalContacts.contactIds
      );

      const previouslyRepaired =
        String(link.reason || "")
          .startsWith(`${REPAIR_PREFIX}:`);

      if (
        !decision &&
        !previouslyRepaired
      ) {
        continue;
      }

      if (previouslyRepaired) {
        stats.previouslyRepairedLinks++;
      }

      /*
        Track affected resources even during a resumed repair.

        This allows visibility and communication dates to
        be corrected if an earlier execution was interrupted.
      */

      affectedMailboxes.set(
        String(link.mailboxId),
        link.mailboxId
      );

      affectedCustomers.set(
        String(link.customerId),
        link.customerId
      );

      if (decision) {
        if (link.matchStatus === "confirmed") {
          stats.incorrectConfirmedLinks++;
        }

        if (link.matchStatus === "suggested") {
          stats.incorrectSuggestedLinks++;
        }

        if (samples.length < 20) {
          samples.push({
            linkId: String(link._id),

            customerId: String(link.customerId),

            previousStatus: link.matchStatus,

            proposedStatus: decision.status,

            reason: decision.reason,
          });
        }
      }

      if (!APPLY) continue;

      if (
        decision &&

        (
          link.matchStatus !== decision.status ||

          link.reason !== decision.reason ||

          link.isPrimary === true
        )
      ) {
        const result = await CustomerLink.updateOne(
          {
            _id: link._id,

            matchStatus: link.matchStatus,

            updatedAt: link.updatedAt,
          },

          {
            $set: {
              matchStatus: decision.status,

              isPrimary: false,

              matchingRuleVersion:
                MATCHING_RULE_VERSION,

              reason: decision.reason,
            },
          }
        );

        if (!result.matchedCount) {
          throw new Error(
            "CONCURRENT_MAPPING_CHANGE_DETECTED"
          );
        }

        if (decision.status === "rejected") {
          stats.linksRejected++;
        } else {
          stats.linksReturnedForReview++;
        }
      }

      /*
        Remove the wrong customer assignment from active
        automatic follow-ups.

        Manually created follow-ups remain untouched.
      */

      const remainingConfirmed =
        await CustomerLink.exists({
          mailboxId: link.mailboxId,

          customerId: link.customerId,

          matchStatus: "confirmed",
        });

      if (!remainingConfirmed) {
        const followUpResult =
          await FollowUp.updateMany(
            {
              triggerMailboxId: link.mailboxId,

              customerId: link.customerId,

              source: "automatic",

              isActive: true,
            },

            {
              $set: {
                customerId: null,
              },
            }
          );

        stats.automaticFollowUpsCorrected +=
          followUpResult.modifiedCount || 0;
      }
    }
  } finally {
    await cursor.close();
  }

  /* -------------------------------------------------------
     REPAIR BUSINESS VISIBILITY

     Preserve any other legitimate confirmed association.
  ------------------------------------------------------- */

  if (APPLY) {
    for (const mailboxId of affectedMailboxes.values()) {
      const hasConfirmed =
        await CustomerLink.exists({
          mailboxId,

          matchStatus: "confirmed",
        });

      if (hasConfirmed) continue;

      const result = await Mailbox.updateOne(
        {
          _id: mailboxId,

          visibility: "business",
        },

        {
          $set: {
            visibility: "unclassified",
          },
        }
      );

      stats.mailboxVisibilityUpdated +=
        result.modifiedCount || 0;
    }

    for (const customerId of affectedCustomers.values()) {
      await rebuildCustomerDates(customerId);

      stats.customersRecalculated++;
    }
  }

  console.log("\nCUSTOMER MAPPING REPAIR REPORT");

  console.table({
    ...stats,

    affectedMailboxes: affectedMailboxes.size,

    affectedCustomers: affectedCustomers.size,
  });

  if (samples.length) {
    console.log("\nSample incorrect associations:");

    console.table(samples);
  }

  if (!APPLY) {
    console.log(
      "\nPreview completed. No records modified."
    );
  } else {
    console.log(
      "\nRepair completed successfully."
    );

    console.log(
      "Gmail messages and attachments were preserved."
    );
  }
}

main()
  .catch(error => {
    const message = String(
      error?.message || ""
    );

    const safeError =
      /^[A-Z_]+$/.test(message)
        ? message
        : error?.code ||
          error?.name ||
          "ERROR";

    console.error(
      "[BHARAT CONNECT] Mapping repair failed:",
      safeError
    );

    process.exitCode = 1;
  })

  .finally(async () => {
    await mongoose.disconnect();
  });