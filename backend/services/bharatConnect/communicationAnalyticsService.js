const {
  Account,
  Customer,
  CustomerLink,
  Mailbox,
  FollowUp,
  Sync,
} = require("./models");

const { config } = require("./config");

const {
  getMailboxFilter,
  getAuthorizedAccounts,
  requireSuperAdmin,
} = require("./accessService");

const {
  serviceError,
  pageSize,
} = require("./helpers");

const {
  writeAudit,
} = require("./auditService");

function getDateRange(
  from,
  to
) {
  const end =
    to ? new Date(to) : new Date();

  const start = from
    ? new Date(from)
    : new Date(
        end.getTime() -
        30 * 24 * 60 * 60 * 1000
      );

  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    start >= end ||
    end.getTime() - start.getTime() >
      366 * 24 * 60 * 60 * 1000
  ) {
    throw serviceError(
      400,
      "INVALID_DATE_RANGE",
      "Select a valid date range of up to 366 days"
    );
  }

  return {
    $gte: start,
    $lt: end,
  };
}

function activeMessageScope(scope) {
  return {
    $and: [
      scope,

      {
        isSpam: false,
        isTrash: false,
        isDraft: false,
      },
    ],
  };
}

function followUpMailboxLookup(scope) {
  return [
    {
      $lookup: {
        from: Mailbox.collection.name,

        localField: "triggerMailboxId",

        foreignField: "_id",

        pipeline: [
          {
            $match:
              activeMessageScope(scope),
          },

          {
            $project: {
              _id: 1,
              accountId: 1,
              messageId: 1,
            },
          },
        ],

        as: "visibleMailbox",
      },
    },

    {
      $unwind:
        "$visibleMailbox",
    },
  ];
}

async function getDashboard(
  actor,
  {
    view = "my_mailbox",

    from = null,

    to = null,
  } = {}
) {
  const dateRange =
    getDateRange(from, to);

  const scope =
    await getMailboxFilter(
      actor,
      view
    );

  const accountIds =
    scope.accountId.$in;

  const messageFilter = {
    $and: [
      activeMessageScope(scope),

      {
        internalDate: dateRange,
      },
    ],
  };

  const pendingFilter = {
    accountId: {
      $in: accountIds,
    },

    isActive: true,
  };

  if (view === "my_mailbox") {
    pendingFilter.assignedUserId =
      actor._id;
  }

  const [
    messageStats,
    followUpStats,
    customerStats,
    syncStates,
  ] = await Promise.all([
    Mailbox.aggregate([
      {
        $match: messageFilter,
      },

      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,

                mailboxCopies: {
                  $sum: 1,
                },

                incomingCopies: {
                  $sum: {
                    $cond: [
                      {
                        $eq: [
                          "$direction",
                          "incoming",
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },

                outgoingCopies: {
                  $sum: {
                    $cond: [
                      {
                        $eq: [
                          "$direction",
                          "outgoing",
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },

                unreadCopies: {
                  $sum: {
                    $cond: [
                      "$isUnread",
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],

          distinctMessages: [
            {
              $group: {
                _id: "$messageId",
              },
            },

            {
              $count: "total",
            },
          ],
        },
      },
    ]).option({
      maxTimeMS: config.mongoTimeoutMs,
    }),

    FollowUp.aggregate([
      {
        $match: pendingFilter,
      },

      ...followUpMailboxLookup(scope),

      {
        $group: {
          _id: null,

          pendingFollowUps: {
            $sum: 1,
          },

          pendingReplyTasks: {
            $sum: {
              $cond: [
                {
                  $eq: [
                    "$followUpType",
                    "pending_reply",
                  ],
                },
                1,
                0,
              ],
            },
          },

          overdueFollowUps: {
            $sum: {
              $cond: [
                {
                  $lt: [
                    "$dueAt",
                    new Date(),
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]).option({
      maxTimeMS: config.mongoTimeoutMs,
    }),

    Mailbox.aggregate([
      {
        $match: messageFilter,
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
              $project: {
                customerId: 1,
              },
            },
          ],

          as: "customerLinks",
        },
      },

      {
        $unwind:
          "$customerLinks",
      },

      {
        $group: {
          _id:
            "$customerLinks.customerId",
        },
      },

      {
        $count:
          "totalCustomers",
      },
    ]).option({
      maxTimeMS: config.mongoTimeoutMs,
    }),

    Sync.find({
      accountId: {
        $in: accountIds,
      },
    })
      .select(
        "accountId initialSyncCompleted " +
        "syncStatus lastSuccessfulSyncAt"
      )
      .lean(),
  ]);

  const totals =
    messageStats[0]?.totals?.[0] ||
    {};

  const reminders =
    followUpStats[0] ||
    {};

  const result = {
    view,

    connectedAccounts:
      accountIds.length,

    initialImportCompleted:
      accountIds.length > 0 &&
      accountIds.every(
        (accountId) =>
          syncStates.some(
            (state) =>
              String(state.accountId) ===
                String(accountId) &&
              state.initialSyncCompleted
          )
      ),

    customersCommunicated:
      customerStats[0]?.totalCustomers ||
      0,

    distinctMessages:
      messageStats[0]
        ?.distinctMessages?.[0]?.total ||
      0,

    mailboxCopies:
      totals.mailboxCopies || 0,

    incomingCopies:
      totals.incomingCopies || 0,

    outgoingCopies:
      totals.outgoingCopies || 0,

    unreadCopies:
      totals.unreadCopies || 0,

    pendingFollowUps:
      reminders.pendingFollowUps || 0,

    pendingReplyTasks:
      reminders.pendingReplyTasks || 0,

    overdueFollowUps:
      reminders.overdueFollowUps || 0,
  };

  if (view === "all_customers") {
    await writeAudit({
      actor,

      action:
        "management_mailbox_access",

      resourceType: "report",
    });
  }

  return result;
}

async function getOverdueCustomerReport(
  actor,
  {
    view = "my_mailbox",

    limit = 25,
  } = {}
) {
  const scope =
    await getMailboxFilter(
      actor,
      view
    );

  const filter = {
    isActive: true,

    customerId: {
      $ne: null,
    },

    dueAt: {
      $lte: new Date(),
    },

    accountId:
      scope.accountId,
  };

  if (view === "my_mailbox") {
    filter.assignedUserId =
      actor._id;
  }

  const items = await FollowUp.aggregate([
    {
      $match: filter,
    },

    ...followUpMailboxLookup(scope),

    {
      $group: {
        _id: "$customerId",

        pendingTasks: {
          $sum: 1,
        },

        oldestDueAt: {
          $min: "$dueAt",
        },

        oldestPendingSince: {
          $min: {
            $ifNull: [
              "$pendingSince",
              "$dueAt",
            ],
          },
        },

        assignedUsers: {
          $addToSet:
            "$assignedUserId",
        },
      },
    },

    {
      $sort: {
        oldestDueAt: 1,
      },
    },

    {
      $limit: pageSize(limit),
    },

    {
      $lookup: {
        from: Customer.collection.name,

        localField: "_id",

        foreignField: "_id",

        pipeline: [
          {
            $project: {
              companyName: 1,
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
      $project: {
        customerId: "$_id",

        companyName:
          "$customer.companyName",

        pendingTasks: 1,

        oldestDueAt: 1,

        oldestPendingSince: 1,

        assignedUsers: 1,

        overdueDays: {
          $floor: {
            $divide: [
              {
                $subtract: [
                  new Date(),
                  "$oldestDueAt",
                ],
              },

              86400000,
            ],
          },
        },
      },
    },
  ]).option({
    maxTimeMS: config.mongoTimeoutMs,
  });

  if (view === "all_customers") {
    await writeAudit({
      actor,

      action:
        "management_mailbox_access",

      resourceType: "report",

      affectedCount:
        items.length,
    });
  }

  return items;
}

async function getEmployeeReport(
  actor,
  {
    from = null,

    to = null,
  } = {}
) {
  requireSuperAdmin(actor);

  const dateRange =
    getDateRange(from, to);

  const accounts =
    await getAuthorizedAccounts(
      actor,
      "all_customers"
    );

  const scope =
    await getMailboxFilter(
      actor,
      "all_customers"
    );

  const [messages, followups] =
    await Promise.all([
      Mailbox.aggregate([
        {
          $match: {
            $and: [
              activeMessageScope(scope),

              {
                internalDate:
                  dateRange,
              },
            ],
          },
        },

        {
          $group: {
            _id: "$accountId",

            totalEmails: {
              $sum: 1,
            },

            incomingEmails: {
              $sum: {
                $cond: [
                  {
                    $eq: [
                      "$direction",
                      "incoming",
                    ],
                  },
                  1,
                  0,
                ],
              },
            },

            outgoingEmails: {
              $sum: {
                $cond: [
                  {
                    $eq: [
                      "$direction",
                      "outgoing",
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]).option({
        maxTimeMS:
          config.mongoTimeoutMs,
      }),

      FollowUp.aggregate([
        {
          $match: {
            accountId:
              scope.accountId,

            isActive: true,
          },
        },

        ...followUpMailboxLookup(scope),

        {
          $group: {
            _id: "$accountId",

            pendingFollowUps: {
              $sum: 1,
            },

            overdueFollowUps: {
              $sum: {
                $cond: [
                  {
                    $lt: [
                      "$dueAt",
                      new Date(),
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]).option({
        maxTimeMS:
          config.mongoTimeoutMs,
      }),
    ]);

  const messageMap = new Map(
    messages.map(
      (item) => [
        String(item._id),
        item,
      ]
    )
  );

  const followUpMap = new Map(
    followups.map(
      (item) => [
        String(item._id),
        item,
      ]
    )
  );

  const result = accounts.map(
    (account) => {
      const id =
        String(account._id);

      const emailStats =
        messageMap.get(id) || {};

      const reminderStats =
        followUpMap.get(id) || {};

      return {
        accountId: account._id,

        userId: account.userId,

        employeeName:
          account.displayName,

        emailAddress:
          account.emailAddress,

        totalEmails:
          emailStats.totalEmails || 0,

        incomingEmails:
          emailStats.incomingEmails || 0,

        outgoingEmails:
          emailStats.outgoingEmails || 0,

        pendingFollowUps:
          reminderStats.pendingFollowUps || 0,

        overdueFollowUps:
          reminderStats.overdueFollowUps || 0,
      };
    }
  );

  result.sort(
    (a, b) =>
      b.overdueFollowUps -
      a.overdueFollowUps
  );

  await writeAudit({
    actor,

    action:
      "management_mailbox_access",

    resourceType: "report",

    affectedCount:
      result.length,
  });

  return result;
}

module.exports = {
  getDashboard,
  getOverdueCustomerReport,
  getEmployeeReport,
};