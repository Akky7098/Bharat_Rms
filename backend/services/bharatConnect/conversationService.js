"use strict";

const {
  Customer,
  CustomerLink,
  Mailbox,
  Message,
  Attachment,
} = require("./models");

const { config } = require("./config");

const {
  buildEmailPresentation,
  groupPresentationAttachments,
} = require("./emailPresentationService");

const {
  normalizeCommunicationCategory,
  classifyCommunication,
  buildTimelineCategoryMatch,
} = require("./communicationCategoryService");

const {
  getMailboxFilter,
  assertMailboxAccess,
  assertCustomerAccess,
} = require("./accessService");

const { writeAudit } = require("./auditService");

const {
  objectId,
  pageSize,
  encodeCursor,
  decodeCursor,
  normalizeCompanyName,
  serviceError,
} = require("./helpers");

/* =========================================================
   MESSAGE PREVIEW FIELDS
========================================================= */

const MESSAGE_PREVIEW_FIELDS = {
  from: 1,
  to: 1,
  cc: 1,
  subject: 1,
  snippet: 1,
  hasAttachments: 1,
  attachmentCount: 1,
  messageType: 1,
  parseStatus: 1,
};

/* =========================================================
   CLEAN EMAIL PRESENTATION AND CATEGORY CLASSIFICATION

   Original email content remains unchanged.

   Add lightweight presentation and classification metadata
   without writing additional records to MongoDB.
========================================================= */

function withMessagePresentation(message) {
  if (!message) {
    return null;
  }

  return {
    ...message,

    presentation:
      buildEmailPresentation(message),

    communicationCategories:
      classifyCommunication(message),
  };
}

/* =========================================================
   CUSTOMER TIMELINE ATTACHMENT PREVIEWS

   Fetch bounded attachment metadata only for authorized
   representative mailbox records currently being returned.

   Never download attachment content here.
========================================================= */

async function attachTimelineAttachments(rows) {
  const mailboxIds = rows
    .filter(
      row =>
        row._id &&
        (
          row.message?.hasAttachments ||
          Number(row.message?.attachmentCount || 0) > 0
        )
    )
    .map(row => row._id);

  if (!mailboxIds.length) {
    return rows;
  }

  try {
    const groups = await Attachment.aggregate([
      {
        $match: {
          mailboxId: {
            $in: mailboxIds,
          },
        },
      },

      {
        $project: {
          _id: 1,
          mailboxId: 1,
          originalFileName: 1,
          mimeType: 1,
          sizeBytes: 1,
          isInline: 1,
          documentType: 1,
          downloadStatus: 1,
          scanStatus: 1,
        },
      },

      {
        $sort: {
          mailboxId: 1,
          isInline: 1,
          _id: 1,
        },
      },

      {
        $group: {
          _id: "$mailboxId",

          totalCount: {
            $sum: 1,
          },

          files: {
            $firstN: {
              input: "$$ROOT",
              n: 8,
            },
          },
        },
      },
    ]).option({
      maxTimeMS: config.mongoTimeoutMs,
    });

    const byMailbox = new Map(
      groups.map(group => [
        String(group._id),
        group,
      ])
    );

    return rows.map(row => {
      const group = byMailbox.get(
        String(row._id)
      );

      if (!group) {
        return row;
      }

      const presentation =
        groupPresentationAttachments(
          group.files,
          row.message?.presentation
        );

      return {
        ...row,

        attachmentPresentation: {
          ...presentation,

          totalCount:
            group.totalCount,

          hasMore:
            group.totalCount > group.files.length,
        },
      };
    });

  } catch (error) {
    /*
      Attachment previews are optional.

      Preserve the existing timeline response if attachment
      metadata queries temporarily fail.
    */

    console.error(
      "[BHARAT CONNECT] Attachment preview unavailable:",
      error?.code ||
      error?.name ||
      "UNKNOWN_ERROR"
    );

    return rows;
  }
}

/* =========================================================
   CURSOR PAGINATION
========================================================= */

function cursorFilter(cursor, dateField) {
  if (!cursor) return {};

  return {
    $or: [
      {
        [dateField]: {
          $lt: cursor.date,
        },
      },
      {
        [dateField]: cursor.date,

        _id: {
          $lt: cursor.id,
        },
      },
    ],
  };
}

/* =========================================================
   MANAGEMENT ACCESS AUDIT
========================================================= */

async function auditManagementView(
  actor,
  view,
  resourceType,
  resourceId = null,
  affectedCount = 0
) {
  if (view !== "all_customers") return;

  await writeAudit({
    actor,

    action: "management_mailbox_access",

    resourceType,
    resourceId,
    affectedCount,
  });
}

/* =========================================================
   ATTACH MESSAGE PREVIEWS
========================================================= */

async function attachMessagePreviews(rows) {
  if (!rows.length) return [];

  const messages = await Message.find({
    _id: {
      $in: rows.map(row => row.messageId),
    },
  })
    .select(MESSAGE_PREVIEW_FIELDS)
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  const messageMap = new Map(
    messages.map(message => [
      String(message._id),
      withMessagePresentation(message),
    ])
  );

  return rows.map(row => ({
    ...row,

    message:
      messageMap.get(String(row.messageId)) ||
      null,
  }));
}

/* =========================================================
   MAILBOX LIST

   Authorization, folders, search and cursor pagination.
========================================================= */




async function listMailbox(
  actor,
  {
    view = "my_mailbox",
    accountId = null,
    threadId = null,
    folder = "all",
    search = "",
    cursor = null,
    limit = 25,
  } = {}
) {
  const scope = await getMailboxFilter(
    actor,
    view
  );

  const conditions = [scope];

  if (accountId) {
    conditions.push({
      accountId: objectId(accountId),
    });
  }

  if (threadId) {
    conditions.push({
      threadId: objectId(threadId),
    });
  }

  const folders = {
    all: {
      isSpam: false,
      isTrash: false,
      isDraft: false,
    },

    inbox: {
      labelIds: "INBOX",
      isTrash: false,
      isSpam: false,
    },

    sent: {
      direction: "outgoing",
      isDraft: false,
      isTrash: false,
      isSpam: false,
    },

    unread: {
      isUnread: true,
      isSpam: false,
      isTrash: false,
      isDraft: false,
    },

    archive: {
      isArchived: true,
    },

    spam: {
      isSpam: true,
    },

    trash: {
      isTrash: true,
    },

    drafts: {
      isDraft: true,
    },
  };

  if (!Object.hasOwn(folders, folder)) {
    throw serviceError(
      400,
      "INVALID_FOLDER",
      "Invalid mailbox folder"
    );
  }

  conditions.push(folders[folder]);

  conditions.push(
    cursorFilter(
      decodeCursor(cursor),
      "internalDate"
    )
  );

  const size = pageSize(limit);

  const fields = {
    _id: 1,
    accountId: 1,
    messageId: 1,
    threadId: 1,
    direction: 1,
    internalDate: 1,
    labelIds: 1,
    isUnread: 1,
    isStarred: 1,
    isDraft: 1,
    visibility: 1,
  };

  const term = String(search).trim();

  if (term.length > 200) {
    throw serviceError(
      400,
      "INVALID_SEARCH",
      "Search is too long."
    );
  }

  let rows;

  if (term) {
    const literal = term.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

    rows = await Mailbox.aggregate([
      {
        $match: {
          $and: conditions,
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
                ...MESSAGE_PREVIEW_FIELDS,
                bodyText: 1,
              },
            },
          ],

          as: "preview",
        },
      },

      {
        $match: {
          $or: [
            "subject",
            "snippet",
            "bodyText",
            "from.email",
            "from.name",
            "to.email",
            "cc.email",
          ].map(field => ({
            [`preview.${field}`]: {
              $regex: literal,
              $options: "i",
            },
          })),
        },
      },

      {
        $sort: {
          internalDate: -1,
          _id: -1,
        },
      },

      {
        $limit: size + 1,
      },

      {
        $project: fields,
      },
    ]).option({
      maxTimeMS: config.mongoTimeoutMs,
    });

  } else {
    rows = await Mailbox.find({
      $and: conditions,
    })
      .select(fields)
      .sort({
        internalDate: -1,
        _id: -1,
      })
      .limit(size + 1)
      .maxTimeMS(config.mongoTimeoutMs)
      .lean();
  }

  const hasMore = rows.length > size;

  const selected = rows.slice(0, size);

  const last = selected[selected.length - 1];

  await auditManagementView(
    actor,
    view,
    "mailbox",
    null,
    selected.length
  );

  return {
    items:
      await attachMessagePreviews(selected),

    nextCursor:
      hasMore && last
        ? encodeCursor(
            last.internalDate,
            last._id
          )
        : null,
  };
}

/* =========================================================
   CUSTOMER DIRECTORY

   Preserve the existing RMS customer directory.
========================================================= */



function customerListPageSize(limit = 25) {
  const number = Number(limit);

  if (
    !Number.isSafeInteger(number) ||
    number < 1
  ) {
    return 25;
  }

  return Math.min(100, number);
}




async function listCustomers(
  actor,
  {
    view = "my_mailbox",
    search = "",
    afterId = null,
    limit = 25,
  } = {}
) {
  const scope = await getMailboxFilter(
    actor,
    view
  );

const size = customerListPageSize(limit);


  const filter = {
    status: "active",
  };

  if (afterId) {
    filter._id = {
      $gt: objectId(afterId),
    };
  }

  if (String(search).trim()) {
    const normalized = normalizeCompanyName(
      String(search).slice(0, 100)
    );

    const escaped = normalized.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

    filter.normalizedCompanyName = {
      $regex: `^${escaped}`,
    };
  }

  let items;

  if (
    actor.role === "super_admin" &&
    view === "all_customers"
  ) {
    items = await Customer.find(filter)
      .select(
        "_id companyName normalizedCompanyName " +
        "customerType identityStatus sources"
      )
      .sort({
        _id: 1,
      })
      .limit(size + 1)
      .maxTimeMS(config.mongoTimeoutMs)
      .lean();

  } else {
    items = await Customer.aggregate([
      {
        $match: filter,
      },

      {
        $sort: {
          _id: 1,
        },
      },

      {
        $lookup: {
          from: CustomerLink.collection.name,

          localField: "_id",
          foreignField: "customerId",

          pipeline: [
            {
              $match: {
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
                      $and: [
                        scope,
                        {
                          isDraft: false,
                          isTrash: false,
                          isSpam: false,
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
              $limit: 1,
            },

            {
              $project: {
                _id: 1,
              },
            },
          ],

          as: "accessibleLinks",
        },
      },

      {
        $match: {
          "accessibleLinks.0": {
            $exists: true,
          },
        },
      },

      {
        $limit: size + 1,
      },

      {
        $project: {
          companyName: 1,
          normalizedCompanyName: 1,
          customerType: 1,
        },
      },
    ]).option({
      maxTimeMS: config.mongoTimeoutMs,
    });
  }

  const selected = items.slice(0, size);

  if (selected.length) {
    const summaries = await CustomerLink.aggregate([
      {
        $match: {
          customerId: {
            $in: selected.map(item => item._id),
          },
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
                $and: [
                  scope,
                  {
                    isDraft: false,
                    isTrash: false,
                    isSpam: false,
                  },
                ],
              },
            },

            {
              $project: {
                messageId: 1,
                internalDate: 1,
                isUnread: 1,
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
          _id: {
            customerId: "$customerId",
            messageId: "$mailbox.messageId",
          },

          internalDate: {
            $max: "$mailbox.internalDate",
          },

          unread: {
            $max: {
              $cond: [
                "$mailbox.isUnread",
                1,
                0,
              ],
            },
          },
        },
      },

      {
        $sort: {
          internalDate: -1,
          "_id.messageId": -1,
        },
      },

      {
        $group: {
          _id: "$_id.customerId",

          unreadCount: {
            $sum: "$unread",
          },

          lastCommunicationAt: {
            $first: "$internalDate",
          },

          messageId: {
            $first: "$_id.messageId",
          },
        },
      },
    ]).option({
      maxTimeMS: config.mongoTimeoutMs,
    });

    const previews = summaries.length
      ? await Message.find({
          _id: {
            $in: summaries.map(
              item => item.messageId
            ),
          },
        })
          .select(
            "subject snippet from parseStatus"
          )
          .maxTimeMS(config.mongoTimeoutMs)
          .lean()
      : [];

    const messages = new Map(
      previews.map(item => [
        String(item._id),
        withMessagePresentation(item),
      ])
    );

    const byCustomer = new Map(
      summaries.map(item => [
        String(item._id),
        item,
      ])
    );

    for (const item of selected) {
      const summary = byCustomer.get(
        String(item._id)
      );

      item.unreadCount =
        summary?.unreadCount || 0;

      item.lastCommunicationAt =
        summary?.lastCommunicationAt || null;

      item.latestMessage = summary
        ? messages.get(
            String(summary.messageId)
          ) || null
        : null;
    }
  }

  const last = selected[selected.length - 1];

  await auditManagementView(
    actor,
    view,
    "customer",
    null,
    selected.length
  );

  return {
    items: selected,

    nextAfterId:
      items.length > size && last
        ? last._id
        : null,
  };
}

/* =========================================================
   CUSTOMER COMMUNICATION TIMELINE

   Features:

   1. Unified customer communication history.
   2. Authorized employee/company mailbox scope.
   3. Deduplicated email messages.
   4. Search across the customer's history.
   5. Business communication category filters.
   6. Cursor pagination.
   7. Clean message presentation.
   8. Bounded attachment previews.

   IMPORTANT:
   Authorization is enforced before classification.

   Category and search filters run before the page limit.
   No duplicate database records are created.
========================================================= */

async function getCustomerTimeline(
  actor,
  customerId,
  {
    view = "my_mailbox",
    cursor = null,
    search = "",
    category = "all",
    limit = 25,
  } = {}
) {
  const id = objectId(customerId);

  /* =======================================================
     AUTHORIZE CUSTOMER AND MAILBOX ACCESS
  ======================================================= */

  const scope = await getMailboxFilter(
    actor,
    view
  );

  await assertCustomerAccess(
    actor,
    id,
    view
  );

  /* =======================================================
     VALIDATE COMMUNICATION CATEGORY
  ======================================================= */

  const selectedCategory =
    normalizeCommunicationCategory(category);

  if (!selectedCategory) {
    throw serviceError(
      400,
      "INVALID_COMMUNICATION_CATEGORY",
      "Invalid communication category"
    );
  }

  const categoryMatch =
    buildTimelineCategoryMatch(selectedCategory);

  /* =======================================================
     VALIDATE SEARCH
  ======================================================= */

  const term = String(search).trim();

  if (term.length > 200) {
    throw serviceError(
      400,
      "INVALID_SEARCH",
      "Search must be 200 characters or fewer"
    );
  }

  const literal = term.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );

  const size = pageSize(limit);

  /* =======================================================
     VERIFY ACTIVE CUSTOMER
  ======================================================= */

  const customer = await Customer.findOne({
    _id: id,
    status: "active",
  })
    .select("_id companyName customerType")
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  if (!customer) {
    throw serviceError(
      404,
      "CUSTOMER_NOT_FOUND",
      "Customer not found"
    );
  }

  /* =======================================================
     UNIFIED AUTHORIZED TIMELINE AGGREGATION
  ======================================================= */

  const rows = await CustomerLink.aggregate([
    /*
      Use only confirmed customer-message associations.
    */

    {
      $match: {
        customerId: id,
        matchStatus: "confirmed",
      },
    },

    /*
      Apply mailbox access scope before reading messages.
    */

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
                  isDraft: false,
                  isSpam: false,
                  isTrash: false,
                },
              ],
            },
          },

          {
            $project: {
              _id: 1,
              accountId: 1,
              messageId: 1,
              threadId: 1,
              direction: 1,
              internalDate: 1,
              isUnread: 1,
              isStarred: 1,
              visibility: 1,
              labelIds: 1,
            },
          },
        ],

        as: "mailbox",
      },
    },

    {
      $unwind: "$mailbox",
    },

    /*
      Select one authorized mailbox copy per unique message.
    */

    {
      $sort: {
        "mailbox.internalDate": -1,
        "mailbox._id": -1,
      },
    },

    {
      $group: {
        _id: "$mailbox.messageId",

        representative: {
          $first: "$mailbox",
        },

        date: {
          $max: "$mailbox.internalDate",
        },

        visibleAccountIds: {
          $addToSet: "$mailbox.accountId",
        },
      },
    },

    /*
      Cursor pagination based on date and message identity.
    */

    {
      $match: cursorFilter(
        decodeCursor(cursor),
        "date"
      ),
    },

    {
      $sort: {
        date: -1,
        _id: -1,
      },
    },

    /*
      Only inspect message content when the user activates
      a category or text search.

      Category-only queries retrieve subject and snippet.
      Full email body is included only for text search.
    */

    ...(term || categoryMatch
      ? [
          {
            $lookup: {
              from: Message.collection.name,

              localField: "_id",
              foreignField: "_id",

              pipeline: [
                {
                  $project: {
                    ...(term
                      ? {
                          ...MESSAGE_PREVIEW_FIELDS,
                          bodyText: 1,
                        }
                      : {
                          subject: 1,
                          snippet: 1,
                        }),
                  },
                },
              ],

              as: "searchMessage",
            },
          },

          /*
            Exclude missing message documents.

            Particularly important for the "Other" category,
            where a missing document must not appear as an
            unclassified business message.
          */

          {
            $match: {
              "searchMessage.0": {
                $exists: true,
              },
            },
          },

          /*
            Apply optional text search.
          */

          ...(term
            ? [
                {
                  $match: {
                    $or: [
                      "subject",
                      "snippet",
                      "bodyText",
                      "from.email",
                      "from.name",
                      "to.email",
                      "cc.email",
                    ].map(field => ({
                      [`searchMessage.${field}`]: {
                        $regex: literal,
                        $options: "i",
                      },
                    })),
                  },
                },
              ]
            : []),

          /*
            Apply optional business category filter.

            When text search and category are both selected,
            the message must satisfy both conditions.
          */

          ...(categoryMatch
            ? [
                {
                  $match: categoryMatch,
                },
              ]
            : []),

          /*
            Remove temporary search content.
          */

          {
            $project: {
              searchMessage: 0,
            },
          },
        ]
      : []),

    /*
      Limit is deliberately applied AFTER filtering.
    */

    {
      $limit: size + 1,
    },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  /*
    Retain existing behavior for the unfiltered mailbox.

    An authorized category with no matching emails returns
    an empty result instead of CUSTOMER_NOT_FOUND.
  */

  if (
    view === "my_mailbox" &&
    !cursor &&
    !term &&
    selectedCategory === "all" &&
    !rows.length
  ) {
    throw serviceError(
      404,
      "CUSTOMER_NOT_FOUND",
      "Customer not found"
    );
  }

  const selected = rows.slice(0, size);

  const last = selected[selected.length - 1];

  /* =======================================================
     LOAD VISIBLE PAGE PRESENTATION AND ATTACHMENTS
  ======================================================= */

  const previews = await attachTimelineAttachments(
    await attachMessagePreviews(
      selected.map(row => ({
        ...row.representative,

        visibleAccountIds:
          row.visibleAccountIds,
      }))
    )
  );

  /* =======================================================
     MANAGEMENT ACCESS AUDIT
  ======================================================= */

  await auditManagementView(
    actor,
    view,
    "customer",
    id,
    previews.length
  );

  /* =======================================================
     RETURN TIMELINE PAGE
  ======================================================= */

  return {
    customer,

    category: selectedCategory,

    items: previews,

    nextCursor:
      rows.length > size && last
        ? encodeCursor(
            last.date,
            last._id
          )
        : null,
  };
}

/* =========================================================
   COMPLETE EMAIL DETAILS AND ATTACHMENTS

   Original content and complete attachment metadata are
   loaded only when the user requests individual details.
========================================================= */

async function getEmailDetails(
  actor,
  mailboxId,
  view = "my_mailbox"
) {
  const mailbox = await assertMailboxAccess(
    actor,
    mailboxId,
    view
  );

  const [message, attachments] =
    await Promise.all([
      Message.findById(mailbox.messageId)
        .select(
          "from to cc replyTo subject snippet " +
          "internetMessageId inReplyTo references " +
          "hasAttachments attachmentCount messageType " +
          "parseStatus +bodyText +bodyHtml"
        )
        .maxTimeMS(config.mongoTimeoutMs)
        .lean(),

      Attachment.find({
        mailboxId: mailbox._id,
      })
        .select(
          "originalFileName mimeType sizeBytes " +
          "isInline documentType downloadStatus scanStatus"
        )
        .limit(300)
        .maxTimeMS(config.mongoTimeoutMs)
        .lean(),
    ]);

  if (!message) {
    throw serviceError(
      404,
      "MESSAGE_NOT_FOUND",
      "Email content not found"
    );
  }

  await writeAudit({
    actor,

    accountId: mailbox.accountId,

    action:
      view === "all_customers"
        ? "management_mailbox_access"
        : "email_viewed",

    resourceType: "mailbox",

    resourceId: mailbox._id,
  });

  const presentedMessage =
    withMessagePresentation(message);

  const attachmentPresentation =
    groupPresentationAttachments(
      attachments,
      presentedMessage.presentation
    );

  return {
    mailbox: {
      _id: mailbox._id,
      accountId: mailbox.accountId,
      threadId: mailbox.threadId,
      direction: mailbox.direction,
      internalDate: mailbox.internalDate,
      isUnread: mailbox.isUnread,
    },

    message: presentedMessage,

    /*
      Retain original attachments for existing consumers.
    */

    attachments,

    attachmentPresentation: {
      ...attachmentPresentation,

      totalCount: attachments.length,

      hasMore:
        Number(message.attachmentCount || 0) >
        attachments.length,
    },
  };
}

/* =========================================================
   ORIGINAL GMAIL THREAD CONVERSATION
========================================================= */

async function getThreadConversation(
  actor,
  threadId,
  options = {}
) {
  return listMailbox(actor, {
    ...options,
    threadId,
  });
}

/* =========================================================
   ACTIVE CUSTOMER CONVERSATIONS

   Customer-wise communication list.

   Confirmed business communication only.
   Deduplicated message counts.
   Latest communication first.
========================================================= */

async function listActiveConversations(
  actor,
  {
    view = "my_mailbox",
    search = "",
    cursor = null,
    limit = 25,
    unreadOnly = false,
  } = {}
) {
  const scope = await getMailboxFilter(
    actor,
    view
  );

const size = customerListPageSize(limit);
  const term = String(search || "").trim();

  if (term.length > 100) {
    throw serviceError(
      400,
      "INVALID_SEARCH",
      "Search is too long"
    );
  }

  const normalized =
    normalizeCompanyName(term);

  const escaped = normalized.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );

  const rows = await CustomerLink.aggregate([
    {
      $match: {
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
              $and: [
                scope,
                {
                  visibility: "business",
                  isDraft: false,
                  isSpam: false,
                  isTrash: false,
                },
              ],
            },
          },

          {
            $project: {
              messageId: 1,
              internalDate: 1,
              isUnread: 1,
              direction: 1,
              accountId: 1,
            },
          },
        ],

        as: "copy",
      },
    },

    {
      $unwind: "$copy",
    },

    {
      $group: {
        _id: {
          customerId: "$customerId",
          messageId: "$copy.messageId",
        },

        date: {
          $max: "$copy.internalDate",
        },

        unread: {
          $max: {
            $cond: [
              {
                $and: [
                  "$copy.isUnread",
                  {
                    $eq: [
                      "$copy.direction",
                      "incoming",
                    ],
                  },
                ],
              },
              1,
              0,
            ],
          },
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
        _id: "$_id.customerId",

        date: {
          $first: "$date",
        },

        latestMessageId: {
          $first: "$_id.messageId",
        },

        unreadCount: {
          $sum: "$unread",
        },

        messageCount: {
          $sum: 1,
        },
      },
    },

    ...(unreadOnly
      ? [
          {
            $match: {
              unreadCount: {
                $gt: 0,
              },
            },
          },
        ]
      : []),

    {
      $lookup: {
        from: Customer.collection.name,

        localField: "_id",
        foreignField: "_id",

        pipeline: [
          {
            $match: {
              status: "active",

              ...(normalized
                ? {
                    normalizedCompanyName: {
                      $regex: escaped,
                    },
                  }
                : {}),
            },
          },

          {
            $project: {
              companyName: 1,
              normalizedCompanyName: 1,
              customerType: 1,
            },
          },
        ],

        as: "customer",
      },
    },

    {
      $unwind: "$customer",
    },

    {
      $match: cursorFilter(
        decodeCursor(cursor),
        "date"
      ),
    },

    {
      $sort: {
        date: -1,
        _id: -1,
      },
    },

    {
      $limit: size + 1,
    },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  const selected = rows.slice(0, size);

  const messages = await Message.find({
    _id: {
      $in: selected.map(
        row => row.latestMessageId
      ),
    },
  })
    .select(MESSAGE_PREVIEW_FIELDS)
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  const previews = new Map(
    messages.map(message => [
      String(message._id),
      withMessagePresentation(message),
    ])
  );

  const items = selected.map(row => ({
    ...row.customer,

    lastCommunicationAt:
      row.date,

    unreadCount:
      row.unreadCount,

    messageCount:
      row.messageCount,

    latestMessage:
      previews.get(
        String(row.latestMessageId)
      ) || null,
  }));

  const last = selected[selected.length - 1];

  await auditManagementView(
    actor,
    view,
    "customer",
    null,
    items.length
  );

  return {
    items,

    nextCursor:
      rows.length > size && last
        ? encodeCursor(
            last.date,
            last._id
          )
        : null,
  };
}

/* =========================================================
   SEPARATE COMMUNICATION QUEUES

   review   = Unknown/unconfirmed communication
   other    = Newsletters
   delivery = Delivery failure notifications

   These existing queues are independent of the new
   customer timeline business category filters.
========================================================= */

async function listCommunicationQueue(
  actor,
  {
    queue = "review",
    view = "my_mailbox",
    cursor = null,
    limit = 25,
    search = "",
  } = {}
) {
  if (
    !["review", "other", "delivery"].includes(queue)
  ) {
    throw serviceError(
      400,
      "INVALID_QUEUE",
      "Invalid communication queue"
    );
  }

  const scope = await getMailboxFilter(
    actor,
    view
  );

  const size = pageSize(limit);

  const term = String(search || "").trim();

  if (term.length > 200) {
    throw serviceError(
      400,
      "INVALID_SEARCH",
      "Search is too long"
    );
  }

  const literal = term.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );

  const types =
    queue === "delivery"
      ? ["delivery_failure"]
      : queue === "other"
        ? ["newsletter"]
        : null;

  const rows = await Mailbox.aggregate([
    {
      $match: {
        $and: [
          scope,

          {
            isDraft: false,
            isSpam: false,
            isTrash: false,
          },

          cursorFilter(
            decodeCursor(cursor),
            "internalDate"
          ),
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

          {
            $limit: 1,
          },

          {
            $project: {
              _id: 1,
            },
          },
        ],

        as: "confirmed",
      },
    },

    ...(queue === "delivery"
      ? []
      : [
          {
            $match: {
              "confirmed.0": {
                $exists: false,
              },
            },
          },
        ]),

    {
      $lookup: {
        from: Message.collection.name,

        localField: "messageId",
        foreignField: "_id",

        pipeline: [
          {
            $project: {
              ...MESSAGE_PREVIEW_FIELDS,
              bodyText: 1,
            },
          },
        ],

        as: "preview",
      },
    },

    {
      $unwind: "$preview",
    },

    {
      $match: types
        ? {
            "preview.messageType": {
              $in: types,
            },
          }
        : {
            "preview.messageType": {
              $nin: [
                "newsletter",
                "delivery_failure",
              ],
            },
          },
    },

    ...(term
      ? [
          {
            $match: {
              $or: [
                "subject",
                "snippet",
                "bodyText",
                "from.email",
                "to.email",
              ].map(field => ({
                [`preview.${field}`]: {
                  $regex: literal,
                  $options: "i",
                },
              })),
            },
          },
        ]
      : []),

    {
      $sort: {
        internalDate: -1,
        _id: -1,
      },
    },

    {
      $limit: size + 1,
    },

    {
      $project: {
        accountId: 1,
        messageId: 1,
        threadId: 1,
        direction: 1,
        internalDate: 1,
        isUnread: 1,
        visibility: 1,
      },
    },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  const selected = rows.slice(0, size);

  const last = selected[selected.length - 1];

  await auditManagementView(
    actor,
    view,
    "mailbox",
    null,
    selected.length
  );

  return {
    items:
      await attachMessagePreviews(selected),

    nextCursor:
      rows.length > size && last
        ? encodeCursor(
            last.internalDate,
            last._id
          )
        : null,
  };
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  listMailbox,
  listCustomers,
  listActiveConversations,
  listCommunicationQueue,
  getCustomerTimeline,
  getEmailDetails,
  getThreadConversation,
};