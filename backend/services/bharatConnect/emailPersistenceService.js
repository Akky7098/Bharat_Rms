"use strict";

const {
  Thread,
  Message,
  Mailbox,
  Attachment,
  CustomerLink,
} = require("./models");

const {
  upsertUnique,
  uniqueStrings,
} = require("./helpers");

const {
  matchMailboxMessage,
} = require("./customerMatchingService");

const INCOMPLETE = new Date(0);

async function persistEmail({
  account,
  parsed,
  internalEmails,
  guard = async () => {},
}) {
  const {
    message: messageData,
    mailbox: mailboxData,
    attachments,
  } = parsed;

  const participants = uniqueStrings([
    messageData.from?.email,
    ...messageData.to.map(person => person.email),
    ...messageData.cc.map(person => person.email),
  ]);

  const mailboxFilter = {
    accountId: account._id,
    gmailMessageId: mailboxData.gmailMessageId,
  };

  const previous = await Mailbox.findOne(
    mailboxFilter
  )
    .select("_id messageId visibility")
    .lean();

  await guard();

  if (previous) {
    await Mailbox.updateOne(
      { _id: previous._id },
      {
        $set: {
          lastSyncedAt: INCOMPLETE,
        },
      }
    );
  }

  const thread = await upsertUnique(
    Thread,
    {
      accountId: account._id,
      gmailThreadId: mailboxData.gmailThreadId,
    },
    {
      $setOnInsert: {
        accountId: account._id,
        gmailThreadId: mailboxData.gmailThreadId,
        subject: messageData.subject,
        normalizedSubject:
          messageData.normalizedSubject,
      },

      $min: {
        firstMessageAt: mailboxData.internalDate,
      },

      $max: {
        lastMessageAt: mailboxData.internalDate,
      },

      $addToSet: {
        participantEmails: {
          $each: participants,
        },
      },

      $set: {
        lastSyncedAt: new Date(),
        status: "active",
      },
    }
  );

  const message = await upsertUnique(
    Message,
    {
      deduplicationKey:
        messageData.deduplicationKey,
    },
    {
      $setOnInsert: messageData,
    }
  );

  await guard();

  if (
    previous &&
    String(previous.messageId) !==
      String(message._id)
  ) {
    await CustomerLink.deleteMany({
      mailboxId: previous._id,
    });

    await Mailbox.updateOne(
      {
        _id: previous._id,
        visibility: {
          $ne: "excluded",
        },
      },
      {
        $set: {
          visibility: "unclassified",
        },
      }
    );
  }

  const mailbox = await upsertUnique(
    Mailbox,
    mailboxFilter,
    {
      $set: {
        messageId: message._id,
        threadId: thread._id,

        gmailThreadId:
          mailboxData.gmailThreadId,

        gmailHistoryId:
          mailboxData.gmailHistoryId,

        direction:
          mailboxData.direction,

        internalDate:
          mailboxData.internalDate,

        labelIds:
          mailboxData.labelIds,

        bcc:
          mailboxData.bcc,

        isUnread:
          mailboxData.isUnread,

        isStarred:
          mailboxData.isStarred,

        isImportant:
          mailboxData.isImportant,

        isDraft:
          mailboxData.isDraft,

        isSpam:
          mailboxData.isSpam,

        isTrash:
          mailboxData.isTrash,

        isArchived:
          mailboxData.isArchived,

        syncStatus: "active",

        lastSyncedAt: INCOMPLETE,
      },

      $setOnInsert: {
        accountId: account._id,

        gmailMessageId:
          mailboxData.gmailMessageId,

        visibility: "unclassified",

        firstSyncedAt: new Date(),
      },

      $unset: {
        deletedAt: 1,
      },
    }
  );

  if (attachments.length) {
    const operations = attachments.map(
      attachment => ({
        updateOne: {
          filter: {
            mailboxId: mailbox._id,

            gmailPartId:
              attachment.gmailPartId,
          },

          update: {
            $set: {
              ...attachment,
            },

            $setOnInsert: {
              mailboxId: mailbox._id,

              storageProvider: "gmail",

              downloadStatus:
                "not_downloaded",

              scanStatus:
                "not_scanned",
            },
          },

          upsert: true,
        },
      })
    );

    await Attachment.bulkWrite(
      operations,
      {
        ordered: false,
      }
    );
  }

  if (
    messageData.parseStatus === "parsed"
  ) {
    await Attachment.deleteMany({
      mailboxId: mailbox._id,

      gmailPartId: {
        $nin: attachments.map(
          attachment =>
            attachment.gmailPartId
        ),
      },
    });
  }

  await guard();

  await matchMailboxMessage({
    mailbox: {
      ...mailbox,
      bcc: mailboxData.bcc,
    },

    message: messageData,

    internalEmails,
  });

  await guard();

  await Mailbox.updateOne(
    {
      _id: mailbox._id,
    },
    {
      $set: {
        lastSyncedAt: new Date(),
      },
    }
  );

  return {
    mailboxId: mailbox._id,
    messageId: message._id,
    threadId: thread._id,
  };
}

async function markMessageDeleted(
  accountId,
  gmailMessageId
) {
  const mailbox =
    await Mailbox.findOneAndUpdate(
      {
        accountId,
        gmailMessageId,
      },
      {
        $set: {
          syncStatus: "deleted",

          deletedAt: new Date(),

          lastSyncedAt: new Date(),
        },
      },
      {
        returnDocument: "after",
      }
    )
      .select("threadId")
      .lean();

  return mailbox?.threadId || null;
}

module.exports = {
  persistEmail,
  markMessageDeleted,
};