const {
  Account,
  Thread,
  Message,
  Mailbox,
  CustomerLink,
  FollowUp,
} = require("./models");

const { config } = require("./config");

const {
  normalizeEmail,
  objectId,
  serviceError,
  upsertUnique,
  pageSize,
  decodeCursor,
  encodeCursor,
} = require("./helpers");

const {
  getMailboxFilter,
  assertMailboxAccess,
} = require("./accessService");

const {
  writeAudit,
} = require("./auditService");

/* =========================================================
   IDENTIFY HUMAN INCOMING EMAIL
========================================================= */

function isHumanIncoming(row) {
  return (
    row.direction === "incoming" &&
    row.message?.messageType === "human"
  );
}

/* =========================================================
   IDENTIFY WHETHER AN EMAIL IS A REPLY
========================================================= */

function respondsTo(
  outgoing,
  incoming
) {
  if (
    outgoing.direction !== "outgoing" ||
    outgoing.internalDate <= incoming.internalDate
  ) {
    return false;
  }

  const original = incoming.message;

  const reply = outgoing.message;

  if (!original || !reply) {
    return false;
  }

  /*
    PRIMARY RULE:
    Internet Message-ID and References.
  */

  if (
    original.internetMessageId &&
    (
      reply.inReplyTo ===
        original.internetMessageId ||

      (reply.references || []).includes(
        original.internetMessageId
      )
    )
  ) {
    return true;
  }

  /*
    SECONDARY RULE:
    A later outgoing email in the same Gmail
    thread addresses the original sender
    or their Reply-To address.
  */

  const expectedRecipients = new Set([
    normalizeEmail(
      original.from?.email
    ),

    ...(original.replyTo || []).map(
      person =>
        normalizeEmail(person.email)
    ),
  ]);

  const recipients = [
    ...(reply.to || []),

    ...(reply.cc || []),
  ].map(person =>
    normalizeEmail(person.email)
  );

  return recipients.some(
    email =>
      email &&
      expectedRecipients.has(email)
  );
}

/* =========================================================
   LOAD THREAD MESSAGES
========================================================= */

async function getThreadMessages(
  threadId
) {
  const filter = {
    threadId,

    syncStatus: "active",

    visibility: {
      $ne: "excluded",
    },

    isDraft: false,

    isSpam: false,

    isTrash: false,
  };

  const [
    rows,
    total,
    unread,
    latestIncoming,
    latestOutgoing,
    firstMessage,
  ] = await Promise.all([
    Mailbox.find(filter)
      .select(
        "_id accountId messageId " +
        "direction internalDate visibility"
      )
      .sort({
        internalDate: -1,

        _id: -1,
      })
      .limit(100)
      .lean(),

    Mailbox.countDocuments(filter),

    Mailbox.countDocuments({
      ...filter,

      isUnread: true,
    }),

    Mailbox.findOne({
      ...filter,

      direction: "incoming",
    })
      .select("internalDate")
      .sort({
        internalDate: -1,
      })
      .lean(),

    Mailbox.findOne({
      ...filter,

      direction: "outgoing",
    })
      .select("internalDate")
      .sort({
        internalDate: -1,
      })
      .lean(),

    Mailbox.findOne(filter)
      .select("internalDate")
      .sort({
        internalDate: 1,
      })
      .lean(),
  ]);

  const messages = await Message.find({
    _id: {
      $in: rows.map(
        row => row.messageId
      ),
    },
  })
    .select(
      "messageType internetMessageId " +
      "inReplyTo references from replyTo " +
      "to cc subject"
    )
    .lean();

  const map = new Map(
    messages.map(message => [
      String(message._id),

      message,
    ])
  );

  return {
    rows: rows.map(row => ({
      ...row,

      message: map.get(
        String(row.messageId)
      ),
    })),

    total,

    unread,

    latestIncoming,

    latestOutgoing,

    firstMessage,
  };
}

/* =========================================================
   FIND CONFIRMED CUSTOMER
========================================================= */

async function getConfirmedCustomer(
  mailboxId
) {
  const links = await CustomerLink.find({
    mailboxId,

    matchStatus: "confirmed",
  })
    .select("customerId isPrimary")
    .sort({
      isPrimary: -1,
    })
    .limit(2)
    .lean();

  if (
    links.length === 1 ||
    links[0]?.isPrimary
  ) {
    return links[0].customerId;
  }

  return null;
}

/* =========================================================
   RECOMPUTE THREAD AND CUSTOMER FOLLOW-UP

   Only confirmed business communication
   generates automatic pending-reply tasks.
========================================================= */

async function recomputeThread(threadId) {
  const thread = await Thread.findById(
    threadId
  )
    .select("accountId")
    .lean();

  if (!thread) {
    return;
  }

  const account = await Account.findById(
    thread.accountId
  )
    .select("userId")
    .lean();

  if (!account) {
    return;
  }

  const {
    rows,

    total,

    unread,

    latestIncoming,

    latestOutgoing,

    firstMessage,
  } = await getThreadMessages(
    thread._id
  );

  /*
    Preserve follow-ups previously resolved
    through manual action, phone or visits.
  */

  const previouslyResolved =
    await FollowUp.find({
      accountId: thread.accountId,

      threadId: thread._id,

      followUpType: "pending_reply",

      status: "completed",

      triggerMailboxId: {
        $ne: null,
      },

      resolutionType: {
        $in: [
          "no_reply_required",
          "phone_call",
          "customer_visit",
          "manual",
          "resolved_by_team",
        ],
      },
    })
      .select("triggerMailboxId")
      .limit(200)
      .lean();

  const resolvedIds = new Set(
    previouslyResolved.map(item =>
      String(item.triggerMailboxId)
    )
  );

  /*
    Incoming business emails may include
    automated purchase orders and enquiries.

    Newsletters and delivery failures are
    excluded from automatic pending replies.
  */

  const incomingCandidates = rows.filter(
    row =>
      row.direction === "incoming" &&

      row.visibility === "business" &&

      ["human", "automated"].includes(
        row.message?.messageType
      )
  );

  const confirmedLinks =
    incomingCandidates.length
      ? await CustomerLink.find({
          mailboxId: {
            $in: incomingCandidates.map(
              row => row._id
            ),
          },

          matchStatus: "confirmed",
        })
          .select(
            "mailboxId customerId isPrimary"
          )
          .lean()
      : [];

  const confirmedIds = new Set(
    confirmedLinks.map(link =>
      String(link.mailboxId)
    )
  );

  /*
    Unknown emails are handled through
    the identity review queue.

    They must not become confirmed customer
    pending-reply tasks automatically.
  */

  const incoming = incomingCandidates.filter(
    row =>
      confirmedIds.has(
        String(row._id)
      )
  );

  const outgoing = rows.filter(
    row =>
      row.direction === "outgoing"
  );

  const pending = incoming
    .filter(row =>
      !resolvedIds.has(
        String(row._id)
      )
    )
    .filter(row =>
      !outgoing.some(reply =>
        respondsTo(reply, row)
      )
    );

  /*
    Select the oldest outstanding email
    within the evaluated conversation window.
  */

  const outstanding =
    pending[pending.length - 1];

  const windowIds = new Set(
    rows.map(row =>
      String(row._id)
    )
  );

  /*
    Preserve an older pending follow-up
    outside the evaluated 100-message window.
  */

  const olderPending =
    total > rows.length &&

    await FollowUp.findOne({
      accountId: thread.accountId,

      threadId: thread._id,

      followUpType: "pending_reply",

      source: "automatic",

      isActive: true,

      triggerMailboxId: {
        $ne: null,

        $nin: [
          ...windowIds,
        ],
      },
    })
      .select("_id pendingSince")
      .lean();

  let replyStatus = "unknown";

  let pendingSince = null;

  /* =======================================================
     PRESERVE OLDER OUTSTANDING FOLLOW-UP
  ======================================================= */

  if (olderPending) {
    replyStatus =
      "awaiting_our_reply";

    pendingSince =
      olderPending.pendingSince ||
      null;

  /* =======================================================
     CREATE OR UPDATE PENDING CUSTOMER REPLY
  ======================================================= */

  } else if (outstanding) {
    replyStatus =
      "awaiting_our_reply";

    pendingSince =
      outstanding.internalDate;

    const customerId =
      await getConfirmedCustomer(
        outstanding._id
      );

    const filter = {
      accountId: thread.accountId,

      threadId: thread._id,

      followUpType: "pending_reply",

      source: "automatic",

      isActive: true,
    };

    const dueAt = new Date(
      outstanding.internalDate.getTime() +

      config.followUpHours *
        60 *
        60 *
        1000
    );

    await upsertUnique(
      FollowUp,

      filter,

      {
        $set: {
          assignedUserId:
            account.userId,

          customerId,

          triggerMailboxId:
            outstanding._id,

          pendingSince,

          dueAt,

          title: (
            "Reply required: " +

            (
              outstanding.message?.subject ||
              "Customer email"
            )
          ).slice(0, 500),
        },

        $setOnInsert: {
          accountId:
            thread.accountId,

          threadId:
            thread._id,

          followUpType:
            "pending_reply",

          source: "automatic",

          isActive: true,

          status: "open",

          priority: "normal",

          nextReminderAt: dueAt,
        },
      }
    );

  /* =======================================================
     RESOLVE AUTOMATIC FOLLOW-UP
  ======================================================= */

  } else {
    const original = incoming[0];

    const actualReply = original
      ? outgoing.find(reply =>
          respondsTo(
            reply,
            original
          )
        )
      : null;

    if (actualReply) {
      replyStatus = "replied";

    } else if (
      original &&
      resolvedIds.has(
        String(original._id)
      )
    ) {
      replyStatus = "resolved";

    } else if (
      !original &&
      latestOutgoing
    ) {
      replyStatus =
        "awaiting_customer_reply";

    } else {
      replyStatus =
        "no_reply_required";
    }

    /*
      Do not modify manually created reminders.
    */

    await FollowUp.updateMany(
      {
        accountId:
          thread.accountId,

        threadId:
          thread._id,

        followUpType:
          "pending_reply",

        source: "automatic",

        isActive: true,
      },

      {
        $set: {
          status: actualReply
            ? "completed"
            : "cancelled",

          isActive: false,

          completedAt: new Date(),

          resolutionType: actualReply
            ? "email_replied"
            : "no_reply_required",

          resolutionMailboxId:
            actualReply?._id ||
            null,
        },

        $unset: {
          nextReminderAt: 1,
        },
      }
    );
  }

  /* =======================================================
     UPDATE THREAD SUMMARY
  ======================================================= */

  const latest = rows[0];

  await Thread.updateOne(
    {
      _id: thread._id,
    },

    {
      $set: {
        messageCount: total,

        unreadCount: unread,

        firstMessageAt:
          firstMessage?.internalDate ||
          null,

        lastMessageAt:
          latest?.internalDate ||
          null,

        lastIncomingAt:
          latestIncoming?.internalDate ||
          null,

        lastOutgoingAt:
          latestOutgoing?.internalDate ||
          null,

        replyStatus,

        pendingSince,

        status:
          total > 0
            ? "active"
            : "archived",

        ...(latest?.message
          ? {
              subject:
                latest.message.subject ||
                "",
            }
          : {}),
      },
    }
  );
}

/* =========================================================
   CREATE MANUAL CUSTOMER FOLLOW-UP
========================================================= */

async function createManualFollowUp(
  actor,
  input
) {
  const mailbox =
    await assertMailboxAccess(
      actor,

      input.mailboxId,

      "my_mailbox"
    );

  if (
    mailbox.isDraft ||
    mailbox.isSpam ||
    mailbox.isTrash
  ) {
    throw serviceError(
      400,
      "EMAIL_NOT_ELIGIBLE",
      "Invalid email for a follow-up"
    );
  }

  const dueAt = new Date(
    input.dueAt
  );

  const title = String(
    input.title || ""
  ).trim();

  if (
    !Number.isFinite(
      dueAt.getTime()
    ) ||

    !title ||

    title.length > 500
  ) {
    throw serviceError(
      400,
      "INVALID_FOLLOWUP",
      "A valid title and due date are required"
    );
  }

  const customerId =
    await getConfirmedCustomer(
      mailbox._id
    );

  const reminder = await FollowUp.create({
    customerId,

    accountId:
      mailbox.accountId,

    threadId:
      mailbox.threadId,

    triggerMailboxId:
      mailbox._id,

    assignedUserId:
      actor._id,

    title,

    description: String(
      input.description || ""
    ).slice(0, 5000),

    followUpType: "manual",

    source: "manual",

    priority:
      input.priority || "normal",

    status: "open",

    isActive: true,

    dueAt,

    nextReminderAt: dueAt,

    createdBy: actor._id,
  });

  await writeAudit({
    actor,

    accountId:
      mailbox.accountId,

    customerId,

    action: "followup_created",

    resourceType: "followup",

    resourceId: reminder._id,
  });

  return reminder.toObject();
}

/* =========================================================
   LIST AUTHORIZED FOLLOW-UPS
========================================================= */

async function listFollowUps(
  actor,
  {
    view = "my_mailbox",

    overdueOnly = false,

    cursor = null,

    limit = 25,
  } = {}
) {
  const scope =
    await getMailboxFilter(
      actor,
      view
    );

  const size = pageSize(limit);

  const filter = {
    isActive: true,
  };

  if (view === "my_mailbox") {
    filter.assignedUserId =
      objectId(actor._id);
  }

  const conditions = [
    filter,
  ];

  if (overdueOnly) {
    conditions.push({
      dueAt: {
        $lte: new Date(),
      },
    });
  }

  const position =
    decodeCursor(cursor);

  if (position) {
    conditions.push({
      $or: [
        {
          dueAt: {
            $gt: position.date,
          },
        },

        {
          dueAt: position.date,

          _id: {
            $gt: position.id,
          },
        },
      ],
    });
  }

  const rows = await FollowUp.aggregate([
    {
      $match: {
        $and: conditions,
      },
    },

    {
      $lookup: {
        from: Mailbox.collection.name,

        localField: "triggerMailboxId",

        foreignField: "_id",

        pipeline: [
          {
            $match: {
              $and: [
                scope,

                {
                  isSpam: false,

                  isTrash: false,

                  isDraft: false,
                },
              ],
            },
          },

          {
            $project: {
              _id: 1,
            },
          },
        ],

        as: "visibleMailbox",
      },
    },

    {
      $match: {
        "visibleMailbox.0": {
          $exists: true,
        },
      },
    },

    {
      $sort: {
        dueAt: 1,

        _id: 1,
      },
    },

    {
      $limit: size + 1,
    },

    {
      $project: {
        visibleMailbox: 0,

        __v: 0,
      },
    },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  const items = rows.slice(
    0,
    size
  );

  const last =
    items[items.length - 1];

  if (view === "all_customers") {
    await writeAudit({
      actor,

      action:
        "management_mailbox_access",

      resourceType: "followup",

      affectedCount:
        items.length,
    });
  }

  return {
    items,

    nextCursor:
      rows.length > size && last
        ? encodeCursor(
            last.dueAt,

            last._id
          )
        : null,
  };
}

/* =========================================================
   COMPLETE CUSTOMER FOLLOW-UP
========================================================= */

async function completeFollowUp(
  actor,
  followUpId,
  {
    view = "my_mailbox",

    resolutionType = "manual",

    resolutionNote = "",
  } = {}
) {
  const followup =
    await FollowUp.findOne({
      _id: objectId(followUpId),

      isActive: true,
    }).lean();

  if (
    !followup ||
    !followup.triggerMailboxId
  ) {
    throw serviceError(
      404,
      "FOLLOWUP_NOT_FOUND",
      "Follow-up not found"
    );
  }

  await assertMailboxAccess(
    actor,

    followup.triggerMailboxId,

    view
  );

  const allowedResolutions = [
    "phone_call",

    "customer_visit",

    "no_reply_required",

    "resolved_by_team",

    "manual",
  ];

  if (
    !allowedResolutions.includes(
      resolutionType
    )
  ) {
    throw serviceError(
      400,
      "INVALID_RESOLUTION",
      "Invalid follow-up resolution"
    );
  }

  const updated =
    await FollowUp.findOneAndUpdate(
      {
        _id: followup._id,

        isActive: true,
      },

      {
        $set: {
          status: "completed",

          isActive: false,

          completedAt: new Date(),

          completedBy: actor._id,

          resolutionType,

          resolutionNote: String(
            resolutionNote
          ).slice(0, 2000),
        },

        $unset: {
          nextReminderAt: 1,
        },
      },

      {
        returnDocument: "after",
      }
    ).lean();

  if (!updated) {
    return {
      alreadyResolved: true,
    };
  }

  await writeAudit({
    actor,

    accountId:
      followup.accountId,

    customerId:
      followup.customerId,

    action:
      "followup_completed",

    resourceType: "followup",

    resourceId:
      followup._id,
  });

  return updated;
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  recomputeThread,

  createManualFollowUp,

  listFollowUps,

  completeFollowUp,
};