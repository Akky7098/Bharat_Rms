const {
  Attachment,
} = require("./models");

const { config } = require("./config");

const {
  assertMailboxAccess,
} = require("./accessService");

const {
  getGmailClient,
  gmailRequestOptions,
} = require("./gmailClientService");

const {
  objectId,
  serviceError,
  sha256,
} = require("./helpers");

const {
  writeAudit,
} = require("./auditService");

function sanitizeFilename(filename) {
  return String(filename || "attachment")
    .replace(/[/\\\x00-\x1f\x7f]/g, "_")
    .replace(/^\.+/, "_")
    .slice(0, 200);
}

function findPart(payload, targetPartId) {
  const queue = [payload];

  let processed = 0;

  while (
    queue.length &&
    processed++ < 500
  ) {
    const part = queue.shift();

    if (!part) continue;

    if (
      String(part.partId || "root") ===
      String(targetPartId)
    ) {
      return part;
    }

    for (const child of part.parts || []) {
      queue.push(child);
    }
  }

  return null;
}

async function downloadAttachment(
  actor,
  attachmentId,
  view = "my_mailbox"
) {
  const attachment = await Attachment.findById(
    objectId(attachmentId)
  ).lean();

  if (!attachment) {
    throw serviceError(
      404,
      "ATTACHMENT_NOT_FOUND",
      "Attachment not found"
    );
  }

  const mailbox = await assertMailboxAccess(
    actor,

    attachment.mailboxId,

    view
  );

  if (attachment.scanStatus === "blocked") {
    throw serviceError(
      403,
      "ATTACHMENT_BLOCKED",
      "This attachment has been blocked"
    );
  }

  if (
    attachment.sizeBytes >
    config.maxAttachmentBytes
  ) {
    throw serviceError(
      413,
      "ATTACHMENT_TOO_LARGE",
      "Attachment exceeds the configured limit"
    );
  }

  const { gmail } =
    await getGmailClient(mailbox.accountId);

  let encoded = "";

  if (attachment.gmailAttachmentId) {
    const response =
      await gmail.users.messages.attachments.get(
        {
          userId: "me",

          messageId:
            mailbox.gmailMessageId,

          id:
            attachment.gmailAttachmentId,
        },
        gmailRequestOptions
      );

    encoded = response.data.data || "";
  } else {
    /*
      Some small MIME attachments are stored
      directly inside the Gmail message part.
    */

    const response =
      await gmail.users.messages.get(
        {
          userId: "me",

          id: mailbox.gmailMessageId,

          format: "full",
        },
        gmailRequestOptions
      );

    const part = findPart(
      response.data.payload,

      attachment.gmailPartId
    );

    if (!part?.body) {
      throw serviceError(
        404,
        "ATTACHMENT_UNAVAILABLE",
        "Attachment is no longer available"
      );
    }

    encoded = part.body.data || "";
  }

  if (
    encoded.length >
    Math.ceil(
      config.maxAttachmentBytes * 4 / 3
    ) + 16
  ) {
    throw serviceError(
      413,
      "ATTACHMENT_TOO_LARGE",
      "Attachment exceeds the configured limit"
    );
  }

  const buffer = Buffer.from(
    encoded,
    "base64url"
  );

  if (
    buffer.length >
    config.maxAttachmentBytes
  ) {
    throw serviceError(
      413,
      "ATTACHMENT_TOO_LARGE",
      "Attachment exceeds the configured limit"
    );
  }

  if (
    attachment.sizeBytes > 0 &&
    buffer.length === 0
  ) {
    throw serviceError(
      404,
      "ATTACHMENT_UNAVAILABLE",
      "Attachment content is unavailable"
    );
  }

  await Attachment.updateOne(
    {
      _id: attachment._id,
    },
    {
      $set: {
        sha256: sha256(buffer),

        lastAccessedAt: new Date(),
      },
    }
  );

  await writeAudit({
    actor,

    accountId: mailbox.accountId,

    action: "attachment_downloaded",

    resourceType: "attachment",

    resourceId: attachment._id,
  });

  return {
    filename: sanitizeFilename(
      attachment.originalFileName
    ),

    buffer,

    /*
      Force downloading rather than rendering
      untrusted files inside your ERP origin.
    */

    contentType: "application/octet-stream",

    originalMimeType: attachment.mimeType,

    size: buffer.length,

    scanStatus: attachment.scanStatus,
  };
}

module.exports = {
  downloadAttachment,
  sanitizeFilename,
};