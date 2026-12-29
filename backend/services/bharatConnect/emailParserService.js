const { simpleParser } = require("mailparser");
const sanitizeHtml = require("sanitize-html");
const iconv = require("iconv-lite");

const { config } = require("./config");

const {
  sha256,
  normalizeEmail,
  uniqueStrings,
} = require("./helpers");

const {
  gmailRequestOptions,
} = require("./gmailClientService");

function getHeader(headers, name) {
  const header = (headers || []).find(
    (item) =>
      String(item.name).toLowerCase() ===
      name.toLowerCase()
  );

  return String(header?.value || "");
}

function sanitizeEmailHtml(html) {
  return sanitizeHtml(
    String(html || ""),
    {
      allowedTags: [
        "p", "div", "span", "br",
        "strong", "b", "i", "em",
        "u", "s", "blockquote",
        "ul", "ol", "li",
        "table", "thead", "tbody",
        "tr", "th", "td",
        "h1", "h2", "h3", "h4",
        "pre", "code", "hr", "a",
      ],

      allowedAttributes: {
        a: ["href", "rel"],
        td: ["colspan", "rowspan"],
        th: ["colspan", "rowspan"],
      },

      allowedSchemes: [
        "https",
        "http",
        "mailto",
      ],

      allowProtocolRelative: false,

      transformTags: {
        a: sanitizeHtml.simpleTransform(
          "a",
          {
            rel: "noopener noreferrer",
          }
        ),
      },
    }
  );
}

function flattenAddresses(addressObject) {
  const output = [];

  function visit(items) {
    for (const item of items || []) {
      if (item.group) {
        visit(item.group);
        continue;
      }

      if (item.address) {
        output.push({
          name: String(item.name || "")
            .slice(0, 300),

          email: normalizeEmail(item.address)
            .slice(0, 320),
        });
      }
    }
  }

  visit(addressObject?.value || []);

  return output.slice(0, 200);
}

function safeDate(value) {
  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date
    : null;
}

async function parseHeaders(headers) {
  /*
    Parse headers independently from the MIME body.
    MailParser handles encoded subjects and addresses.
  */

  const selected = new Set([
    "from", "to", "cc", "bcc",
    "reply-to", "subject", "date",
    "message-id", "in-reply-to", "references",
  ]);

  const lines = (headers || [])
    .filter(
      ({ name }) =>
        selected.has(String(name).toLowerCase())
    )
    .map(
      ({ name, value }) =>
        `${name}: ${String(value || "")
          .replace(/[\r\n]+/g, " ")
          .slice(0, 16384)}`
    );

  return simpleParser(
    Buffer.from(
      lines.join("\r\n") + "\r\n\r\n",
      "utf8"
    ),
    {
      skipHtmlToText: true,
      skipTextToHtml: true,
    }
  );
}

function getMessageType(headers) {
  const autoSubmitted = getHeader(
    headers,
    "Auto-Submitted"
  ).toLowerCase();

  const precedence = getHeader(
    headers,
    "Precedence"
  ).toLowerCase();

  const contentType = getHeader(
    headers,
    "Content-Type"
  ).toLowerCase();

  if (
    contentType.includes(
      "delivery-status"
    )
  ) {
    return "delivery_failure";
  }

  if (
    autoSubmitted === "auto-replied"
  ) {
    return "automated";
  }

  if (
    autoSubmitted &&
    autoSubmitted !== "no"
  ) {
    return "automated";
  }

  if (
    precedence === "bulk" ||
    precedence === "list" ||
    getHeader(headers, "List-Id")
  ) {
    return "newsletter";
  }

  return "human";
}

async function readTextPart(
  gmail,
  gmailMessageId,
  part,
  maxBytes
) {
  const body = part.body || {};

  if (
    Number(body.size || 0) > maxBytes
  ) {
    return {
      text: "",
      partial: true,
    };
  }

  let encoded = body.data || "";

  if (
    !encoded &&
    body.attachmentId
  ) {
    const response =
      await gmail.users.messages.attachments.get(
        {
          userId: "me",
          messageId: gmailMessageId,
          id: body.attachmentId,
        },
        gmailRequestOptions
      );

    encoded = response.data.data || "";
  }

  if (
    encoded.length >
      Math.ceil(maxBytes * 4 / 3) + 16
  ) {
    return {
      text: "",
      partial: true,
    };
  }

  const bytes = Buffer.from(
    encoded,
    "base64url"
  );

  const contentType = getHeader(
    part.headers,
    "Content-Type"
  );

  const charsetMatch =
    contentType.match(
      /charset\s*=\s*["']?([^;"'\s]+)/i
    );

  const charset = charsetMatch?.[1] || "utf-8";

  const text = iconv.encodingExists(charset)
    ? iconv.decode(
        bytes.subarray(0, maxBytes),
        charset
      )
    : bytes
        .subarray(0, maxBytes)
        .toString("utf8");

  return {
    text,

    partial:
      bytes.length > maxBytes,
  };
}

async function parseGmailMessage(
  gmail,
  account,
  gmailMessage
) {
  const payload = gmailMessage.payload || {};

  const headers = payload.headers || [];

  const parsed = await parseHeaders(headers);

  const from =
    flattenAddresses(parsed.from)[0] ||
    {
      name: "Unknown sender",
      email: "unknown",
    };

  const to = flattenAddresses(parsed.to);
  const cc = flattenAddresses(parsed.cc);
  const bcc = flattenAddresses(parsed.bcc);

  const replyTo =
    flattenAddresses(parsed.replyTo);

  const bodyParts = {
    text: [],
    html: [],
  };

  const attachments = [];

  let partial = false;
  let partCount = 0;

  let remainingBytes =
    config.maxBodyBytes;

  async function walk(part, depth = 0) {
    if (
      depth > 30 ||
      ++partCount > 300
    ) {
      partial = true;
      return;
    }

    const mimeType = String(
      part.mimeType || ""
    ).toLowerCase();

    const filename = String(
      part.filename || ""
    );

    const disposition = getHeader(
      part.headers,
      "Content-Disposition"
    ).toLowerCase();

    const contentId = getHeader(
      part.headers,
      "Content-ID"
    );

    const isAttachment = Boolean(
      filename ||
      disposition.startsWith("attachment") ||
      (
        !mimeType.startsWith("multipart/") &&
        mimeType !== "text/plain" &&
        mimeType !== "text/html" &&
        part.body?.size
      ) ||
      (
        mimeType === "message/rfc822"
      )
    );

    if (isAttachment) {
      attachments.push({
        gmailPartId: String(
          part.partId || "root"
        ),

        gmailAttachmentId:
          part.body?.attachmentId || "",

        originalFileName:
          (filename || "attachment")
            .slice(0, 500),

        mimeType:
          mimeType ||
          "application/octet-stream",

        sizeBytes: Math.max(
          0,
          Number(part.body?.size) || 0
        ),

        contentId,

        isInline:
          disposition.startsWith("inline") ||
          Boolean(contentId),
      });

      return;
    }

    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        await walk(child, depth + 1);
      }

      return;
    }

    if (
      mimeType === "text/plain" ||
      mimeType === "text/html"
    ) {
      if (remainingBytes <= 0) {
        partial = true;
        return;
      }

      const result = await readTextPart(
        gmail,
        gmailMessage.id,
        part,
        remainingBytes
      );

      remainingBytes -=
        Buffer.byteLength(result.text);

      partial ||= result.partial;

      if (mimeType === "text/plain") {
        bodyParts.text.push(result.text);
      } else {
        bodyParts.html.push(result.text);
      }
    }
  }

  await walk(payload);

  let bodyText = bodyParts.text.join("\n");

  const rawHtml = bodyParts.html.join("\n");

  const bodyHtml =
    sanitizeEmailHtml(rawHtml);

  if (!bodyText && bodyHtml) {
    bodyText = sanitizeHtml(
      bodyHtml,
      {
        allowedTags: [],
        allowedAttributes: {},
      }
    );
  }

  const labelIds = uniqueStrings(
    gmailMessage.labelIds || []
  );

  const internalDate =
    safeDate(Number(gmailMessage.internalDate)) ||
    new Date();

  const headerDate =
    getHeader(headers, "Date")
      ? safeDate(parsed.date)
      : null;

  const internetMessageId = String(
    parsed.messageId || ""
  ).slice(0, 1000);

  const subject = String(
    parsed.subject || ""
  ).slice(0, 4000);

  const references = Array.isArray(
    parsed.references
  )
    ? parsed.references
    : String(parsed.references || "")
        .split(/\s+/)
        .filter(Boolean);

  const message = {
    internetMessageId,

    inReplyTo: String(
      parsed.inReplyTo || ""
    ).slice(0, 1000),

    references: references
      .map((value) => String(value).slice(0, 1000))
      .slice(-100),

    from,
    to,
    cc,
    replyTo,

    subject,

    normalizedSubject: subject
      .trim()
      .toLowerCase(),

    bodyText,

    bodyHtml,

    snippet: bodyText
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500),

    messageDate:
      headerDate || internalDate,

    headerDate:
      headerDate || undefined,

    messageType:
      getMessageType(headers),

    hasAttachments:
      attachments.length > 0,

    attachmentCount:
      attachments.length,

    parseStatus:
      partial ? "partial" : "parsed",

    parserVersion: 1,
  };

  /*
    Only shared message content participates
    in central-message deduplication.

    BCC, mailbox labels and Gmail IDs are
    never included in the shared document.
  */

  const contentHash = sha256(
    JSON.stringify({
      internetMessageId,

      from,
      to,
      cc,
      replyTo,

      subject,

      inReplyTo: message.inReplyTo,

      references: message.references,

      date: headerDate?.toISOString() || "",

      bodyText,
      rawHtml,

      attachments: attachments.map(
        (item) => ({
          name: item.originalFileName,
          mimeType: item.mimeType,
          size: item.sizeBytes,
          contentId: item.contentId,
        })
      ),
    })
  );

  const deduplicationKey =
    internetMessageId && !partial
      ? sha256(
          `message:${internetMessageId}:${contentHash}`
        )
      : sha256(
          `mailbox:${account._id}:${gmailMessage.id}:${contentHash}`
        );

  message.contentHash = contentHash;

  message.deduplicationKey =
    deduplicationKey;

  let direction = "incoming";

  if (labelIds.includes("SENT")) {
    direction = "outgoing";
  } else if (labelIds.includes("DRAFT")) {
    direction = "outgoing";
  }

  const mailbox = {
    gmailMessageId: gmailMessage.id,

    gmailThreadId: gmailMessage.threadId,

    gmailHistoryId: String(
      gmailMessage.historyId || ""
    ),

    internalDate,

    direction,

    labelIds,

    bcc,

    isUnread:
      labelIds.includes("UNREAD"),

    isStarred:
      labelIds.includes("STARRED"),

    isImportant:
      labelIds.includes("IMPORTANT"),

    isDraft:
      labelIds.includes("DRAFT"),

    isSpam:
      labelIds.includes("SPAM"),

    isTrash:
      labelIds.includes("TRASH"),

    isArchived:
      !labelIds.includes("INBOX") &&
      !labelIds.includes("DRAFT") &&
      !labelIds.includes("SPAM") &&
      !labelIds.includes("TRASH"),
  };

  return {
    message,
    mailbox,
    attachments,
  };
}

module.exports = {
  parseGmailMessage,
  sanitizeEmailHtml,
};