const crypto = require("node:crypto");
const nodemailer = require("nodemailer");

const {
  Message,
} = require("./models");

const { config } = require("./config");

const {
  assertMailboxAccess,
} = require("./accessService");

const {
  normalizeEmail,
  validEmail,
  emailDomain,
  uniqueStrings,
  serviceError,
} = require("./helpers");

const {
  sanitizeFilename,
} = require("./attachmentService");

const transporter = nodemailer.createTransport({
  streamTransport: true,
  buffer: true,
  newline: "windows",
});

function validateRecipients(values) {
  if (!Array.isArray(values || [])) {
    throw serviceError(
      400,
      "INVALID_RECIPIENTS",
      "Recipients must be an array"
    );
  }

  const recipients = uniqueStrings(
    (values || []).map(normalizeEmail)
  );

  if (
    recipients.length > 50 ||
    recipients.some(
      (email) => !validEmail(email)
    )
  ) {
    throw serviceError(
      400,
      "INVALID_RECIPIENTS",
      "One or more recipients are invalid"
    );
  }

  return recipients;
}

function validateSubject(value) {
  const subject = String(value || "");

  if (
    subject.length > 4000 ||
    /[\r\n]/.test(subject)
  ) {
    throw serviceError(
      400,
      "INVALID_SUBJECT",
      "Invalid email subject"
    );
  }

  return subject;
}

function validMessageIdentifier(value) {
  return (
    typeof value === "string" &&
    value.length <= 1000 &&
    /^<[^<>\s@]+@[^<>\s]+>$/.test(value)
  );
}

function prepareAttachments(input = []) {
  if (
    !Array.isArray(input) ||
    input.length > 10
  ) {
    throw serviceError(
      400,
      "INVALID_ATTACHMENTS",
      "Maximum 10 attachments are supported"
    );
  }

  let totalBytes = 0;

  const attachments = input.map((item) => {
    if (!Buffer.isBuffer(item.buffer)) {
      throw serviceError(
        400,
        "INVALID_ATTACHMENT",
        "Invalid attachment content"
      );
    }

    totalBytes += item.buffer.length;

    return {
      filename: sanitizeFilename(
        item.originalname ||
        item.filename ||
        "attachment"
      ),

      content: item.buffer,

      contentType:
        "application/octet-stream",
    };
  });

  if (
    totalBytes > config.maxOutgoingBytes
  ) {
    throw serviceError(
      413,
      "ATTACHMENTS_TOO_LARGE",
      "Combined attachments exceed 5 MB"
    );
  }

  return attachments;
}

async function composeEmail({
  actor,
  account,
  input,
  files = [],
}) {
  const operation = input.operation || "new";

  if (
    !["new", "reply", "forward"]
      .includes(operation)
  ) {
    throw serviceError(
      400,
      "INVALID_EMAIL_OPERATION",
      "Invalid email operation"
    );
  }

  let to = validateRecipients(input.to);
  let cc = validateRecipients(input.cc);
  let bcc = validateRecipients(input.bcc);

  let subject = validateSubject(input.subject);

  let text = String(input.text || "");

  let gmailThreadId;

  let inReplyTo;

  let references;

  if (
    Buffer.byteLength(text) >
    config.maxBodyBytes
  ) {
    throw serviceError(
      413,
      "EMAIL_BODY_TOO_LARGE",
      "Email body exceeds the configured limit"
    );
  }

  if (operation !== "new") {
    const mailbox = await assertMailboxAccess(
      actor,

      input.mailboxId,

      "my_mailbox"
    );

    if (
      String(mailbox.accountId) !==
      String(account._id)
    ) {
      throw serviceError(
        403,
        "EMAIL_ACCOUNT_MISMATCH",
        "Reply using the original mailbox"
      );
    }

    if (
      mailbox.isDraft ||
      mailbox.isSpam ||
      mailbox.isTrash
    ) {
      throw serviceError(
        400,
        "EMAIL_NOT_ELIGIBLE",
        "This email cannot be used"
      );
    }

    const original = await Message.findById(
      mailbox.messageId
    )
      .select(
        "from to cc replyTo subject " +
        "internetMessageId references parseStatus " +
        "+bodyText"
      )
      .lean();

    if (!original) {
      throw serviceError(
        404,
        "ORIGINAL_EMAIL_NOT_FOUND",
        "Original email not found"
      );
    }

    if (operation === "reply") {
      if (!to.length) {
        if (
          mailbox.direction === "outgoing"
        ) {
          to = (original.to || [])
            .map((person) => person.email);
        } else {
          to = original.replyTo?.length
            ? original.replyTo.map(
                (person) => person.email
              )
            : [original.from?.email];
        }
      }

      to = validateRecipients(
        to.filter(
          (email) =>
            normalizeEmail(email) !==
            normalizeEmail(account.emailAddress)
        )
      );

      subject = validateSubject(
        original.subject
      );

      if (
        !validMessageIdentifier(
          original.internetMessageId
        )
      ) {
        throw serviceError(
          409,
          "THREAD_REPLY_UNAVAILABLE",
          "This message cannot be safely threaded. Create a new email instead."
        );
      }

      gmailThreadId =
        mailbox.gmailThreadId;

      inReplyTo =
        original.internetMessageId;

      references = uniqueStrings([
        ...(original.references || [])
          .filter(validMessageIdentifier)
          .slice(-30),

        inReplyTo,
      ]);
    }

    if (operation === "forward") {
      subject = subject || (
        `Fwd: ${original.subject || ""}`
      );

      const originalContent =
        original.bodyText || "";

      text +=
        "\n\n---------- Forwarded message ----------\n" +
        `From: ${original.from?.email || ""}\n` +
        `Subject: ${original.subject || ""}\n\n` +
        originalContent;

      if (
        original.parseStatus !== "parsed"
      ) {
        text +=
          "\n\n[Original message import is incomplete.]";
      }
    }
  }

  subject = validateSubject(subject);

  if (
    !to.length &&
    !cc.length &&
    !bcc.length
  ) {
    throw serviceError(
      400,
      "RECIPIENT_REQUIRED",
      "At least one recipient is required"
    );
  }

  if (!subject.trim() && operation === "new") {
    throw serviceError(
      400,
      "SUBJECT_REQUIRED",
      "Email subject is required"
    );
  }

  cc = cc.filter(
    (email) => !to.includes(email)
  );

  bcc = bcc.filter(
    (email) =>
      !to.includes(email) &&
      !cc.includes(email)
  );

  if (
    to.length + cc.length + bcc.length > 50
  ) {
    throw serviceError(
      400,
      "TOO_MANY_RECIPIENTS",
      "Maximum 50 recipients allowed"
    );
  }

  const attachments =
    prepareAttachments(files);

  if (
    Buffer.byteLength(text) +
      attachments.reduce(
        (total, file) =>
          total + file.content.length,
        0
      ) >
    config.maxOutgoingBytes
  ) {
    throw serviceError(
      413,
      "EMAIL_TOO_LARGE",
      "Email and attachments exceed 5 MB"
    );
  }

  const internetMessageId =
    `<bc.${crypto.randomUUID()}@${emailDomain(
      account.emailAddress
    )}>`;

  const result = await transporter.sendMail({
    from: {
      name: String(
        account.displayName ||
        actor.name ||
        ""
      ).slice(0, 300),

      address:
        account.emailAddress,
    },

    to,
    cc,
    bcc,

    subject,
    text,

    messageId: internetMessageId,

    ...(inReplyTo ? { inReplyTo } : {}),

    ...(references ? { references } : {}),

    attachments,

    disableFileAccess: true,

    disableUrlAccess: true,
  });

  if (
    result.message.length >
    config.maxRawMessageBytes
  ) {
    throw serviceError(
      413,
      "RAW_EMAIL_TOO_LARGE",
      "Encoded email exceeds the configured limit"
    );
  }

  return {
    operation,

    internetMessageId,

    gmailThreadId,

    raw:
      result.message.toString("base64url"),
  };
}

module.exports = {
  composeEmail,
};