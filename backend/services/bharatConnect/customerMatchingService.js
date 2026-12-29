"use strict";

const {
  Account,
  User,
  Customer,
  Contact,
  CustomerLink,
  Mailbox,
  Message,
} = require("./models");

const {
  normalizeEmail,
  emailDomain,
  validEmail,
  uniqueStrings,
  objectId,
  serviceError,
  upsertUnique,
  pageSize,
} = require("./helpers");

const {
  PUBLIC_EMAIL_DOMAINS,
} = require("./customerIdentityService");

const {
  assertMailboxAccess,
  getMailboxFilter,
  requireSuperAdmin,
} = require("./accessService");

const { writeAudit } = require("./auditService");
const { config } = require("./config");

const REMATCH_BATCH_SIZE = 50;
const MATCHING_RULE_VERSION = 2;
const MAX_MATCH_ADDRESSES = 50;

/* =========================================================
   INTERNAL COMPANY IDENTITIES
========================================================= */

function getInternalDomains() {
  return new Set([
    "bharatspecialsteels.com",

    ...String(
      process.env.BHARAT_CONNECT_INTERNAL_DOMAINS || ""
    )
      .split(",")
      .map(normalizeEmail)
      .filter(Boolean),
  ].filter(domain => !PUBLIC_EMAIL_DOMAINS.has(domain)));
}

async function getInternalEmails() {
  const [accounts, users] = await Promise.all([
    Account.find({
      provider: "gmail",
    })
      .select("emailAddress")
      .maxTimeMS(config.mongoTimeoutMs)
      .lean(),

    User.find({
      role: {
        $in: ["user", "admin", "super_admin"],
      },
    })
      .select("email")
      .maxTimeMS(config.mongoTimeoutMs)
      .lean(),
  ]);

  return new Set([
    ...accounts.map(account =>
      normalizeEmail(account.emailAddress)
    ),

    ...users.map(user =>
      normalizeEmail(user.email)
    ),

    ...String(
      process.env.BHARAT_CONNECT_INTERNAL_EMAILS || ""
    )
      .split(",")
      .map(normalizeEmail),
  ].filter(validEmail));
}

function isInternalEmail(email, internalEmails = new Set()) {
  const value = normalizeEmail(email);

  if (!validEmail(value)) return false;

  return (
    internalEmails.has(value) ||
    getInternalDomains().has(emailDomain(value))
  );
}

/* =========================================================
   ACTUAL MESSAGE PARTICIPANTS

   Never match using:
   - Email body
   - Email signature
   - Quoted historical content
   - Unrelated Gmail threads
   - Subject similarity
========================================================= */

function getRelevantEmails(mailbox, message) {
  if (!mailbox || !message) return [];

  let addresses = [];

  if (mailbox.direction === "incoming") {
    addresses = [message.from?.email];
  }

  if (mailbox.direction === "outgoing") {
    addresses = [
      ...(message.to || []).map(person => person.email),
      ...(message.cc || []).map(person => person.email),
      ...(mailbox.bcc || []).map(person => person.email),
    ];
  }

  return uniqueStrings(
    addresses.map(normalizeEmail)
  ).filter(validEmail);
}

function getExternalEmails(mailbox, message, internalEmails) {
  return getRelevantEmails(mailbox, message)
    .filter(email => !isInternalEmail(email, internalEmails));
}

function isNonCustomerMessage(message) {
  return [
    "newsletter",
    "delivery_failure",
  ].includes(message?.messageType);
}

function isEligibleMailbox(mailbox) {
  return Boolean(
    mailbox &&
    mailbox.visibility !== "excluded" &&
    mailbox.syncStatus === "active" &&
    !mailbox.isDraft &&
    !mailbox.isSpam &&
    !mailbox.isTrash &&
    ["incoming", "outgoing"].includes(mailbox.direction)
  );
}

/* =========================================================
   VERIFIED CUSTOMER MATCHING
========================================================= */

async function findCustomerCandidates(
  email,
  internalEmails = null
) {
  const value = normalizeEmail(email);

  if (!validEmail(value)) return [];

  const internal =
    internalEmails || await getInternalEmails();

  // Internal identities can never be customer candidates.

  if (isInternalEmail(value, internal)) {
    return [];
  }

  const contacts = await Contact.find({
    emailAddress: value,

    verificationStatus: "verified",

    status: "active",
  })
    .select("_id customerId")
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  if (contacts.length) {
    const activeCustomers = await Customer.find({
      _id: {
        $in: contacts.map(contact => contact.customerId),
      },

      status: "active",
    })
      .select("_id")
      .maxTimeMS(config.mongoTimeoutMs)
      .lean();

    const activeIds = new Set(
      activeCustomers.map(customer => String(customer._id))
    );

    return contacts
      .filter(contact =>
        activeIds.has(String(contact.customerId))
      )
      .map(contact => ({
        customerId: contact.customerId,
        contactId: contact._id,
        matchedEmail: value,
        matchMethod: "exact_email",
        confidenceScore: 100,
      }));
  }

  const domain = emailDomain(value);

  if (
    !domain ||
    PUBLIC_EMAIL_DOMAINS.has(domain) ||
    getInternalDomains().has(domain)
  ) {
    return [];
  }

  const customers = await Customer.find({
    status: "active",

    domains: {
      $elemMatch: {
        domain,
        verified: true,
        autoMatchEnabled: true,
      },
    },
  })
    .select("_id")
    .limit(2)
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  return customers.map(customer => ({
    customerId: customer._id,
    contactId: null,
    matchedEmail: value,
    matchMethod: "verified_domain",
    confidenceScore: 95,
  }));
}

/* =========================================================
   RESOLVE UNIQUE CUSTOMER CANDIDATES
========================================================= */

async function resolveCandidates(
  addresses,
  internalEmails,
  candidateCache
) {
  const candidateMap = new Map();

  for (const email of addresses) {
    let candidates = candidateCache?.get(email);

    if (!candidates) {
      candidates = await findCustomerCandidates(
        email,
        internalEmails
      );

      candidateCache?.set(email, candidates);
    }

    for (const candidate of candidates) {
      const key = String(candidate.customerId);

      const previous = candidateMap.get(key);

      if (
        !previous ||
        candidate.confidenceScore >
          previous.confidenceScore
      ) {
        candidateMap.set(key, candidate);
      }
    }
  }

  return [...candidateMap.values()];
}

/* =========================================================
   CUSTOMER LINK SAFETY
========================================================= */

function isManualLink(link) {
  return (
    link.matchedBy === "user" &&
    link.matchMethod === "manual"
  );
}

async function downgradeLinks(
  links,
  reason,
  matchStatus = "suggested"
) {
  if (!links.length) return;

  await CustomerLink.updateMany(
    {
      _id: {
        $in: links.map(link => link._id),
      },

      matchStatus: "confirmed",
    },
    {
      $set: {
        matchStatus,
        isPrimary: false,
        matchingRuleVersion: MATCHING_RULE_VERSION,
        reason,
      },
    }
  );
}

async function setBusinessVisibility(mailboxId) {
  await Mailbox.updateOne(
    {
      _id: mailboxId,

      visibility: {
        $ne: "excluded",
      },
    },
    {
      $set: {
        visibility: "business",
      },
    }
  );
}

async function clearBusinessVisibility(mailboxId) {
  const confirmed = await CustomerLink.exists({
    mailboxId,

    matchStatus: "confirmed",
  });

  if (confirmed) return;

  await Mailbox.updateOne(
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
}

/* =========================================================
   MATCH ONE EMAIL

   IMPORTANT:

   Internal classification happens before preserving
   previously confirmed customer mappings.
========================================================= */

async function matchMailboxMessage({
  mailbox,
  message,
  internalEmails,
  candidateCache = null,
}) {
  if (!message || !isEligibleMailbox(mailbox)) {
    return [];
  }

  const internal =
    internalEmails || await getInternalEmails();

  const relevantEmails = getRelevantEmails(
    mailbox,
    message
  );

  const addresses = relevantEmails.filter(
    email => !isInternalEmail(email, internal)
  );

  const existing = await CustomerLink.find({
    mailboxId: mailbox._id,

    matchStatus: "confirmed",
  })
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  /* -------------------------------------------------------
     INTERNAL-ONLY COMMUNICATION

     Internal emails must never remain confirmed under
     an unrelated customer.
  ------------------------------------------------------- */

  if (
    relevantEmails.length > 0 &&
    addresses.length === 0
  ) {
    const automatic = existing.filter(
      link => !isManualLink(link)
    );

    const manual = existing.filter(isManualLink);

    await downgradeLinks(
      automatic,
      "Internal company communication",
      "rejected"
    );

    await downgradeLinks(
      manual,
      "Internal communication requires mapping review"
    );

    await clearBusinessVisibility(mailbox._id);

    return [];
  }

  /* -------------------------------------------------------
     INELIGIBLE OR MISSING PARTICIPANTS
  ------------------------------------------------------- */

  if (
    addresses.length === 0 ||
    isNonCustomerMessage(message)
  ) {
    await downgradeLinks(
      existing,
      "No eligible external customer communication"
    );

    await clearBusinessVisibility(mailbox._id);

    return [];
  }

  /* -------------------------------------------------------
     PRESERVE EXPLICITLY REVIEWED MANUAL MAPPING

     Only for genuine external communication.
  ------------------------------------------------------- */

  const manual = existing.filter(isManualLink);

  if (manual.length > 1) {
    await downgradeLinks(
      existing,
      "Conflicting customer mappings require review"
    );

    await clearBusinessVisibility(mailbox._id);

    return [];
  }

  if (manual.length === 1) {
    await downgradeLinks(
      existing.filter(
        link => String(link._id) !== String(manual[0]._id)
      ),

      "Superseded by reviewed customer mapping"
    );

    await setBusinessVisibility(mailbox._id);

    await updateCommunicationDates(
      mailbox,
      manual
    );

    return manual;
  }

  /* -------------------------------------------------------
     PREVENT AUTO-CONFIRMATION OF LARGE RECIPIENT LISTS
  ------------------------------------------------------- */

  if (addresses.length > MAX_MATCH_ADDRESSES) {
    await downgradeLinks(
      existing,
      "Recipient list requires customer review"
    );

    if (existing.length) {
      await clearBusinessVisibility(mailbox._id);
    }

    return [];
  }

  const candidates = await resolveCandidates(
    addresses,
    internal,
    candidateCache
  );

  const uniqueCandidate =
    candidates.length === 1
      ? candidates[0]
      : null;

  /* -------------------------------------------------------
     REVALIDATE EXISTING AUTOMATIC ASSOCIATIONS

     Old confirmed links are not automatically trusted.
  ------------------------------------------------------- */

  const invalidLinks = existing.filter(link => {
    const matchedEmail = normalizeEmail(link.matchedEmail);

    return (
      isInternalEmail(matchedEmail, internal) ||

      !addresses.includes(matchedEmail) ||

      !uniqueCandidate ||

      String(link.customerId) !==
        String(uniqueCandidate.customerId)
    );
  });

  const internalLinks = invalidLinks.filter(
    link => isInternalEmail(link.matchedEmail, internal)
  );

  const otherInvalidLinks = invalidLinks.filter(
    link => !isInternalEmail(link.matchedEmail, internal)
  );

  await downgradeLinks(
    internalLinks,
    "Internal address cannot identify a customer",
    "rejected"
  );

  await downgradeLinks(
    otherInvalidLinks,
    "Customer identity is no longer uniquely verified"
  );

  /* -------------------------------------------------------
     CREATE OR UPDATE VALID CANDIDATES
  ------------------------------------------------------- */

  const confirmed = [];

  for (const candidate of candidates) {
    const matchStatus = uniqueCandidate
      ? "confirmed"
      : "suggested";

    const filter = {
      mailboxId: mailbox._id,
      customerId: candidate.customerId,
    };

    let link = await upsertUnique(
      CustomerLink,
      filter,
      {
        $setOnInsert: {
          ...candidate,

          mailboxId: mailbox._id,

          matchStatus,

          isPrimary: matchStatus === "confirmed",

          matchedBy: "system",

          matchingRuleVersion: MATCHING_RULE_VERSION,

          reason: uniqueCandidate
            ? "Verified external customer identity"
            : "Multiple customer identities require review",
        },
      }
    );

    /*
      Never automatically reopen rejected mappings.

      Never overwrite manually submitted suggestions.
    */

    if (
      link.matchStatus === "suggested" &&
      matchStatus === "confirmed" &&
      link.matchedBy === "system"
    ) {
      link = await CustomerLink.findOneAndUpdate(
        {
          _id: link._id,

          matchStatus: "suggested",

          matchedBy: "system",
        },
        {
          $set: {
            ...candidate,

            matchStatus: "confirmed",

            isPrimary: true,

            matchingRuleVersion: MATCHING_RULE_VERSION,

            reason: "Verified external customer identity",
          },
        },
        {
          returnDocument: "after",
        }
      ).lean();
    }

    if (
      link?.matchStatus === "confirmed" &&
      uniqueCandidate &&
      String(link.customerId) ===
        String(uniqueCandidate.customerId)
    ) {
      confirmed.push(link);
    }
  }

  if (confirmed.length === 1) {
    await setBusinessVisibility(mailbox._id);

    await updateCommunicationDates(
      mailbox,
      confirmed
    );
  } else if (invalidLinks.length || existing.length) {
    await clearBusinessVisibility(mailbox._id);
  }

  return confirmed;
}

/* =========================================================
   UPDATE CUSTOMER COMMUNICATION DATES
========================================================= */

async function updateCommunicationDates(mailbox, links) {
  if (!links.length || !mailbox.internalDate) return;

  const update = {
    lastCommunicationAt: mailbox.internalDate,
  };

  if (mailbox.direction === "incoming") {
    update.lastIncomingEmailAt = mailbox.internalDate;
  }

  if (mailbox.direction === "outgoing") {
    update.lastOutgoingEmailAt = mailbox.internalDate;
  }

  await Customer.updateMany(
    {
      _id: {
        $in: links.map(link => link.customerId),
      },
    },
    {
      $max: update,
    }
  );
}

/* =========================================================
   REMATCH PREVIOUSLY SYNCHRONIZED EMAILS

   No Gmail API requests.
========================================================= */

async function rematchCustomerMessages(
  actor,
  {
    accountId,
    afterId = null,
    matchedEmail = null,
  } = {}
) {
  requireSuperAdmin(actor);

  const account = await Account.findOne({
    _id: objectId(accountId),

    provider: "gmail",

    businessUseApproved: true,

    syncEnabled: true,

    connectionStatus: "connected",
  })
    .select("_id")
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  if (!account) {
    throw serviceError(
      404,
      "ACCOUNT_NOT_AUTHORIZED",
      "Approved Gmail account not found"
    );
  }

  const filter = {
    accountId: account._id,

    syncStatus: "active",

    visibility: "unclassified",

    isDraft: false,

    isSpam: false,

    isTrash: false,

    direction: {
      $in: ["incoming", "outgoing"],
    },
  };

  if (afterId) {
    filter._id = {
      $gt: objectId(afterId),
    };
  }

  const target = matchedEmail
    ? normalizeEmail(matchedEmail)
    : null;

  if (target && !validEmail(target)) {
    throw serviceError(
      400,
      "INVALID_EMAIL",
      "Invalid email"
    );
  }

  const rows = await Mailbox.find(filter)
    .select(
      "_id messageId accountId threadId direction " +
      "internalDate visibility syncStatus " +
      "isDraft isSpam isTrash +bcc"
    )
    .sort({ _id: 1 })
    .limit(REMATCH_BATCH_SIZE + 1)
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  const hasMore = rows.length > REMATCH_BATCH_SIZE;

  const batch = rows.slice(0, REMATCH_BATCH_SIZE);

  if (!batch.length) {
    return {
      processed: 0,
      matched: 0,
      unmatched: 0,
      skipped: 0,
      nextAfterId: null,
      completed: true,
    };
  }

  const messages = await Message.find({
    _id: {
      $in: batch.map(row => row.messageId),
    },
  })
    .select("_id from to cc messageType")
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  const messageMap = new Map(
    messages.map(message => [
      String(message._id),
      message,
    ])
  );

  const internalEmails = await getInternalEmails();

  const candidateCache = new Map();

  const matchedThreads = new Set();

  let matched = 0;
  let unmatched = 0;
  let skipped = 0;

  for (const mailbox of batch) {
    const message = messageMap.get(
      String(mailbox.messageId)
    );

    if (!message || isNonCustomerMessage(message)) {
      skipped++;
      continue;
    }

    if (
      target &&
      !getRelevantEmails(mailbox, message).includes(target)
    ) {
      skipped++;
      continue;
    }

    const links = await matchMailboxMessage({
      mailbox,

      message,

      internalEmails,

      candidateCache,
    });

    if (links.length) {
      matched++;

      if (mailbox.threadId) {
        matchedThreads.add(String(mailbox.threadId));
      }
    } else {
      unmatched++;
    }
  }

  if (matchedThreads.size) {
    const { recomputeThread } =
      require("./followUpService");

    for (const threadId of matchedThreads) {
      await recomputeThread(threadId);
    }
  }

  const last = batch[batch.length - 1];

  return {
    processed: batch.length,

    matched,

    unmatched,

    skipped,

    nextAfterId: hasMore && last
      ? last._id
      : null,

    completed: !hasMore,
  };
}

/* =========================================================
   VALIDATE MANUAL CUSTOMER MAPPING
========================================================= */

async function assertExternalCommunication(mailbox) {
  if (!isEligibleMailbox(mailbox)) {
    throw serviceError(
      400,
      "EMAIL_NOT_ELIGIBLE",
      "This email cannot be mapped to a customer"
    );
  }

  const [message, mailboxDetails, internalEmails] =
    await Promise.all([
      Message.findById(mailbox.messageId)
        .select("from to cc messageType")
        .lean(),

      Mailbox.findById(mailbox._id)
        .select("messageId +bcc")
        .lean(),

      getInternalEmails(),
    ]);

  if (
    !message ||
    !mailboxDetails ||
    String(mailboxDetails.messageId) !==
      String(mailbox.messageId) ||
    isNonCustomerMessage(message)
  ) {
    throw serviceError(
      400,
      "EMAIL_NOT_ELIGIBLE",
      "This email cannot be mapped to a customer"
    );
  }

  const externalEmails = getExternalEmails(
    {
      ...mailbox,

      bcc: mailboxDetails.bcc || [],
    },

    message,

    internalEmails
  );

  if (!externalEmails.length) {
    throw serviceError(
      400,
      "INTERNAL_COMMUNICATION",
      "Internal company emails cannot be mapped to customers"
    );
  }

  return externalEmails;
}

/* =========================================================
   SUBMIT BUSINESS EMAIL FOR REVIEW
========================================================= */

async function submitBusinessEmailForReview(
  actor,
  mailboxId,
  customerId = null
) {
  const mailbox = await assertMailboxAccess(
    actor,
    mailboxId,
    "my_mailbox"
  );

  await assertExternalCommunication(mailbox);

  if (customerId) {
    const id = objectId(customerId);

    const customer = await Customer.exists({
      _id: id,
      status: "active",
    });

    if (!customer) {
      throw serviceError(
        404,
        "CUSTOMER_NOT_FOUND",
        "Customer not found"
      );
    }

    await upsertUnique(
      CustomerLink,

      {
        mailboxId: mailbox._id,
        customerId: id,
      },

      {
        $setOnInsert: {
          mailboxId: mailbox._id,

          customerId: id,

          matchMethod: "manual",

          matchStatus: "suggested",

          matchedBy: "user",

          matchingRuleVersion: MATCHING_RULE_VERSION,

          reason: "Submitted by mailbox owner",
        },
      }
    );
  }

  await setBusinessVisibility(mailbox._id);

  return {
    submitted: true,
  };
}

/* =========================================================
   CONFIRM CUSTOMER MAPPING
========================================================= */

async function confirmCustomerMapping(
  actor,
  mailboxId,
  customerId
) {
  requireSuperAdmin(actor);

  const mailbox = await assertMailboxAccess(
    actor,
    mailboxId,
    "all_customers"
  );

  await assertExternalCommunication(mailbox);

  const id = objectId(customerId);

  const customer = await Customer.exists({
    _id: id,
    status: "active",
  });

  if (!customer) {
    throw serviceError(
      404,
      "CUSTOMER_NOT_FOUND",
      "Customer not found"
    );
  }

  const conflicting = await CustomerLink.exists({
    mailboxId: mailbox._id,

    matchStatus: "confirmed",

    customerId: {
      $ne: id,
    },
  });

  if (conflicting) {
    throw serviceError(
      409,
      "CUSTOMER_MAPPING_CONFLICT",
      "This email is already confirmed for another customer"
    );
  }

  const link = await upsertUnique(
    CustomerLink,

    {
      mailboxId: mailbox._id,
      customerId: id,
    },

    {
      $set: {
        matchStatus: "confirmed",

        matchMethod: "manual",

        matchedEmail: "",

        contactId: null,

        confidenceScore: 100,

        isPrimary: true,

        matchedBy: "user",

        reviewedBy: actor._id,

        reviewedAt: new Date(),

        matchingRuleVersion: MATCHING_RULE_VERSION,

        reason: "Customer mapping approved by administrator",
      },

      $setOnInsert: {
        mailboxId: mailbox._id,
        customerId: id,
      },
    }
  );

  await setBusinessVisibility(mailbox._id);

  await writeAudit({
    actor,

    accountId: mailbox.accountId,

    customerId: id,

    action: "customer_mapping_confirmed",

    resourceType: "customer_link",

    resourceId: link._id,
  });

  await updateCommunicationDates(
    mailbox,
    [link]
  );

  return link;
}

/* =========================================================
   UNKNOWN CUSTOMER CONTACTS

   Preserve existing authorization and pagination.
========================================================= */

async function listUnknownContacts(
  actor,
  {
    view = "my_mailbox",
    limit = 25,
    afterEmail = "",
  } = {}
) {
  const scope = await getMailboxFilter(actor, view);

  const internalEmails = await getInternalEmails();

  const size = pageSize(limit);

  const after = normalizeEmail(afterEmail);

  if (after && !validEmail(after)) {
    throw serviceError(
      400,
      "INVALID_CURSOR",
      "Invalid contact cursor"
    );
  }

  const domains = [...getInternalDomains()];

  const rows = await Mailbox.aggregate([
    {
      $match: {
        $and: [
          scope,
          {
            isDraft: false,
            isSpam: false,
            isTrash: false,

            visibility: {
              $ne: "excluded",
            },

            direction: {
              $in: ["incoming", "outgoing"],
            },
          },
        ],
      },
    },

    {
      $lookup: {
        from: CustomerLink.collection.name,

        localField: "_id",

        foreignField: "mailboxId",

        pipeline: [
          {
            $match: {
              matchStatus: "confirmed",
            },
          },

          { $limit: 1 },

          { $project: { _id: 1 } },
        ],

        as: "confirmed",
      },
    },

    {
      $match: {
        "confirmed.0": {
          $exists: false,
        },
      },
    },

    {
      $lookup: {
        from: Message.collection.name,

        localField: "messageId",

        foreignField: "_id",

        pipeline: [
          {
            $project: {
              from: 1,
              to: 1,
              cc: 1,
              subject: 1,
              messageType: 1,
            },
          },
        ],

        as: "message",
      },
    },

    {
      $unwind: "$message",
    },

    {
      $match: {
        "message.messageType": {
          $nin: ["newsletter", "delivery_failure"],
        },
      },
    },

    {
      $set: {
        people: {
          $cond: [
            {
              $eq: ["$direction", "incoming"],
            },

            ["$message.from"],

            {
              $concatArrays: [
                {
                  $ifNull: ["$message.to", []],
                },

                {
                  $ifNull: ["$message.cc", []],
                },
              ],
            },
          ],
        },
      },
    },

    {
      $unwind: "$people",
    },

    {
      $set: {
        email: {
          $toLower: {
            $trim: {
              input: {
                $ifNull: ["$people.email", ""],
              },
            },
          },
        },
      },
    },

    {
      $match: {
        email: {
          $regex: "^[^ @<>]+@[^ @<>]+[.][^ @<>]+$",

          $nin: [...internalEmails],

          ...(after ? { $gt: after } : {}),
        },
      },
    },

    {
      $set: {
        domain: {
          $arrayElemAt: [
            {
              $split: ["$email", "@"],
            },
            -1,
          ],
        },
      },
    },

    {
      $match: {
        domain: {
          $nin: domains,
        },
      },
    },

    {
      $group: {
        _id: {
          email: "$email",
          messageId: "$messageId",
        },

        date: {
          $max: "$internalDate",
        },

        mailboxId: {
          $first: "$_id",
        },

        name: {
          $first: "$people.name",
        },
      },
    },

    {
      $sort: {
        date: -1,
        "_id.messageId": -1,
      },
    },

    {
      $group: {
        _id: "$_id.email",

        messageCount: {
          $sum: 1,
        },

        lastCommunicationAt: {
          $first: "$date",
        },

        mailboxId: {
          $first: "$mailboxId",
        },

        name: {
          $first: "$name",
        },
      },
    },

    {
      $lookup: {
        from: Contact.collection.name,

        localField: "_id",

        foreignField: "emailAddress",

        pipeline: [
          {
            $match: {
              status: "active",

              verificationStatus: "verified",
            },
          },

          { $limit: 1 },

          { $project: { _id: 1 } },
        ],

        as: "known",
      },
    },

    {
      $match: {
        "known.0": {
          $exists: false,
        },
      },
    },

    {
      $sort: {
        _id: 1,
      },
    },

    {
      $limit: size + 1,
    },

    {
      $project: {
        known: 0,
      },
    },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  const items = rows.slice(0, size).map(row => ({
    emailAddress: row._id,

    name: row.name || "",

    messageCount: row.messageCount,

    lastCommunicationAt: row.lastCommunicationAt,

    mailboxId: row.mailboxId,
  }));

  if (view === "all_customers") {
    await writeAudit({
      actor,

      action: "management_mailbox_access",

      resourceType: "mailbox",

      affectedCount: items.length,
    });
  }

  return {
    items,

    nextAfterEmail: rows.length > size
      ? items[items.length - 1].emailAddress
      : null,
  };
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  MATCHING_RULE_VERSION,

  getInternalEmails,

  getInternalDomains,

  isInternalEmail,

  getRelevantEmails,

  getExternalEmails,

  findCustomerCandidates,

  matchMailboxMessage,

  rematchCustomerMessages,

  submitBusinessEmailForReview,

  confirmCustomerMapping,

  listUnknownContacts,
};