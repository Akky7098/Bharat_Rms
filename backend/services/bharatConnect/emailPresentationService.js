"use strict";

/* =========================================================
   BHARAT CONNECT
   INTELLIGENT EMAIL PRESENTATION

   Responsibilities:

   - Hide confidently identified signatures.
   - Collapse safely identified quoted replies.
   - Preserve important commercial information.
   - Produce compact conversation previews.
   - Identify decorative signature attachments.
   - Preserve original email content.

   IMPORTANT:

   This service is presentation-only.

   No MongoDB writes.
   No Gmail API requests.
   No AI API requests.
   No modification of original email content.
========================================================= */

const DEFAULT_PREVIEW_LENGTH = 280;

const MAX_PREVIEW_LENGTH = 500;

/* =========================================================
   NORMALIZE TEXT FOR DISPLAY
========================================================= */

function normalizeDisplayText(value) {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* =========================================================
   TEXT TOKENIZATION
========================================================= */

function words(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/* =========================================================
   PROTECT IMPORTANT BUSINESS CONTENT

   If a potential signature contains commercial instructions,
   prices, measurements or additional business information,
   retain the content rather than risk hiding it.
========================================================= */

function containsBusinessContent(value) {
  const text = String(value || "");

  const businessPatterns = [
    /\b(?:please|kindly|confirm|approve|approved|agreed|arrange|ensure|require)\b/i,

    /\b(?:we|you|customer|supplier)\s+(?:will|shall|must|should|need|have|are)\b/i,

    /\b(?:price|rate|quantity|qty|delivery|payment|dispatch|material|grade|size|tolerance|quotation|discount|validity)\s*[:=]/i,

    /\b(?:INR|USD|EUR|Rs\.?)\s*[\d,.]+/i,

    /₹\s*[\d,.]+/,

    /\b\d+(?:\.\d+)?\s*(?:kg|kgs|mm|cm|pcs|mt|tonnes?)\b/i,

    /(?:^|\s)(?:p\.?\s*s\.?|n\.?\s*b\.?)\s*[:.-]/i,

    /\b(?:purchase order|sales order|proforma invoice|payment terms|delivery terms)\b/i,

    /\b(?:as discussed|as agreed|please note|subject to)\b/i,
  ];

  return businessPatterns.some(
    pattern => pattern.test(text)
  );
}

/* =========================================================
   CHECK WHETHER TEXT REQUIRES QUOTED HISTORY

   Forwarded messages and emails referring to the content
   below must retain that information.
========================================================= */

function dependsOnQuotedHistory(text, subject) {
  if (
    /^\s*(?:fw|fwd)\s*:/i.test(
      String(subject || "")
    )
  ) {
    return true;
  }

  return (
    /\b(?:see|refer|read|check|find)\b.{0,40}\b(?:below|following|forwarded|earlier|trailing)\b/i
      .test(text) ||

    /\b(?:fyi|for your information)\b/i
      .test(text)
  );
}

/* =========================================================
   REMOVE SAFELY IDENTIFIED QUOTED REPLIES

   Only collapse a recognized quoted-message header
   followed by quote-prefixed lines.

   Inline replies and ambiguous forwarded messages
   remain visible.
========================================================= */

function separateQuotedHistory(
  text,
  subject
) {
  const lines = text.split("\n");

  for (
    let index = 1;
    index < lines.length;
    index++
  ) {
    const line = lines[index].trim();

    const quotedHeader =
      /^On\s+.+\s+wrote:\s*$/i.test(line);

    if (!quotedHeader) {
      continue;
    }

    const currentMessage = lines
      .slice(0, index)
      .join("\n")
      .trim();

    if (!currentMessage) {
      continue;
    }

    if (
      dependsOnQuotedHistory(
        currentMessage,
        subject
      )
    ) {
      continue;
    }

    const remainingLines = lines
      .slice(index + 1)
      .filter(line => line.trim());

    if (!remainingLines.length) {
      continue;
    }

    const allQuoted = remainingLines.every(
      line => /^\s*>/.test(line)
    );

    if (!allQuoted) {
      continue;
    }

    return {
      text: currentMessage,

      hidden: true,
    };
  }

  return {
    text,

    hidden: false,
  };
}

/* =========================================================
   IDENTIFY SENDER NAME
========================================================= */

function senderNameMatches(
  tail,
  message
) {
  const senderName =
    message?.from?.name || "";

  const senderWords = words(senderName)
    .filter(word => word.length >= 3);

  const tailWords = new Set(
    words(tail)
  );

  return senderWords.some(
    word => tailWords.has(word)
  );
}

/* =========================================================
   IDENTIFY SHORT NAME-ONLY SIGNATURES
========================================================= */

function isNameOnlySignature(
  tail,
  message
) {
  if (
    tail.length > 80 ||
    containsBusinessContent(tail)
  ) {
    return false;
  }

  const senderWords = new Set(
    words(message?.from?.name || "")
  );

  const tailWords = words(tail);

  if (
    !senderWords.size ||
    !tailWords.length
  ) {
    return false;
  }

  return tailWords.every(
    word => senderWords.has(word)
  );
}

/* =========================================================
   DETECT HIGH-CONFIDENCE SIGNATURE CONTENT

   Requires supporting evidence such as a sender name,
   designation, email address, website or telephone.
========================================================= */

function looksLikeSignature(
  tail,
  message
) {
  const text = tail.trim();

  if (!text) {
    return true;
  }

  if (text.length > 1800) {
    return false;
  }

  if (containsBusinessContent(text)) {
    return false;
  }

  if (
    isNameOnlySignature(text, message)
  ) {
    return true;
  }

  const hasEmail =
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
      .test(text);

  const hasWebsite =
    /(?:https?:\/\/|www\.)\S+/i
      .test(text);

  const hasPhone =
    /\b(?:mobile|mob|phone|tel|telephone)\s*[:.]?\s*\+?[\d\s()-]{8,}/i
      .test(text) ||

    /\+\d{1,3}[\s()-]*\d[\d\s()-]{7,}/
      .test(text);

  const hasDesignation =
    /\b(?:director|managing director|sales executive|sales manager|marketing manager|general manager|assistant manager|purchase manager|accounts manager|chief executive officer|ceo|cfo)\b/i
      .test(text);

  const hasSenderName =
    senderNameMatches(
      text,
      message
    );

  const contactSignals = [
    hasEmail,
    hasWebsite,
    hasPhone,
  ].filter(Boolean).length;

  return (
    (
      hasSenderName &&
      (
        hasDesignation ||
        contactSignals >= 1
      )
    ) ||

    (
      hasDesignation &&
      contactSignals >= 1
    ) ||

    contactSignals >= 2
  );
}

/* =========================================================
   REMOVE EMAIL SIGNATURE FOR DISPLAY

   Supports both:

   1. Proper multiline signatures.
   2. Flattened historical snippets.

   Examples:

   Thanks & Regards, Renu...
   Best Regards, Kumar Nilesh...
========================================================= */

function separateSignature(
  text,
  message
) {
  const signaturePattern =
    /(^|\n|[.!?][ \t]+)([ \t]*(?:thanks[ \t]*(?:&|and)[ \t]*regards|kind[ \t]+regards|best[ \t]+regards|warm[ \t]+regards|with[ \t]+regards|yours[ \t]+(?:faithfully|sincerely)|sincerely|regards|thanks))([ \t]*[,!])?(?=[ \t\n]|$)/gim;

  for (
    const match of text.matchAll(
      signaturePattern
    )
  ) {
    const signatureStart =
      match.index + match[1].length;

    const currentMessage = text
      .slice(0, signatureStart)
      .trim();

    if (!currentMessage) {
      continue;
    }

    const tail = text
      .slice(
        match.index + match[0].length
      )
      .trim();

    if (
      looksLikeSignature(
        tail,
        message
      )
    ) {
      return {
        text: currentMessage,

        hidden: true,
      };
    }
  }

  /* Standard plain-text signature delimiter. */

  const delimiter = /\n--[ \t]*\n/.exec(text);

  if (delimiter) {
    const originalMessage = text
      .slice(0, delimiter.index)
      .trim();

    const tail = text
      .slice(
        delimiter.index +
        delimiter[0].length
      )
      .trim();

    if (
      originalMessage &&
      looksLikeSignature(tail, message)
    ) {
      return {
        text: originalMessage,

        hidden: true,
      };
    }
  }

  return {
    text,

    hidden: false,
  };
}

/* =========================================================
   CREATE COMPACT PREVIEW
========================================================= */

function makePreview(
  text,
  requestedLength
) {
  const size = Number(requestedLength);

  const limit = Number.isInteger(size)
    ? Math.max(
        80,
        Math.min(
          MAX_PREVIEW_LENGTH,
          size
        )
      )
    : DEFAULT_PREVIEW_LENGTH;

  const compact = String(text || "")
    .replace(/\s+/g, " ")
    .trim();

  const characters = Array.from(compact);

  if (characters.length <= limit) {
    return {
      text: compact,

      truncated: false,
    };
  }

  const shortened = characters
    .slice(0, limit - 1)
    .join("");

  const lastSpace =
    shortened.lastIndexOf(" ");

  const preview =
    lastSpace > shortened.length * 0.7

      ? shortened
          .slice(0, lastSpace)
          .trim()

      : shortened.trim();

  return {
    text: `${preview}…`,

    truncated: true,
  };
}

/* =========================================================
   MAIN PRESENTATION FUNCTION
========================================================= */

function buildEmailPresentation(
  message = {},
  options = {}
) {
  const originalText =
    normalizeDisplayText(
      message.bodyText
    );

  const snippet =
    normalizeDisplayText(
      message.snippet
    );

  const source =
    originalText
      ? "body"
      : snippet
        ? "snippet"
        : "empty";

  const input =
    originalText || snippet;

  const hiddenReasons = [];

  if (!input) {
    return {
      displayText: "",

      previewText: "",

      source,

      hasHiddenContent: false,

      hiddenReasons,

      previewTruncated: false,

      signatureHidden: false,

      quoteHidden: false,

      hasPartialSource:
        message.parseStatus === "partial",
    };
  }

  const quoteResult =
    separateQuotedHistory(
      input,
      message.subject
    );

  if (quoteResult.hidden) {
    hiddenReasons.push(
      "quoted_history"
    );
  }

  const signatureResult =
    separateSignature(
      quoteResult.text,
      message
    );

  if (signatureResult.hidden) {
    hiddenReasons.push(
      "signature"
    );
  }

  /*
    Never return an empty cleaned message
    when the original contains text.
  */

  const displayText =
    normalizeDisplayText(
      signatureResult.text
    ) || input;

  const preview = makePreview(
    displayText,

    options.previewLength
  );

  return {
    displayText,

    previewText: preview.text,

    source,

    hasHiddenContent:
      hiddenReasons.length > 0,

    hiddenReasons,

    previewTruncated:
      preview.truncated,

    signatureHidden:
      signatureResult.hidden,

    quoteHidden:
      quoteResult.hidden,

    hasPartialSource:
      source === "snippet" ||
      message.parseStatus === "partial",
  };
}

/* =========================================================
   INLINE SIGNATURE ATTACHMENTS

   Never hide arbitrary image files, technical drawings,
   photographs or customer documents.

   Only group confidently identified inline signature icons.

   Original attachment metadata remains unchanged.
========================================================= */

function isDecorativeAttachment(
  attachment,
  presentation
) {
  if (
    !presentation?.signatureHidden ||
    attachment?.isInline !== true
  ) {
    return false;
  }

  const mimeType = String(
    attachment.mimeType || ""
  ).toLowerCase();

  if (!mimeType.startsWith("image/")) {
    return false;
  }

  const filename = String(
    attachment.originalFileName ||
    attachment.filename ||
    ""
  ).trim();

  return /^(?:email|phone|mobile|website|linkedin|facebook|instagram|twitter|whatsapp|location)[-_ ]?icon\.(?:png|jpe?g|gif|webp|svg)$/i
    .test(filename);
}

/* =========================================================
   GROUP ATTACHMENTS FOR CLEAN DISPLAY
========================================================= */

function groupPresentationAttachments(
  attachments = [],
  presentation = {}
) {
  const visibleAttachments = [];

  const decorativeAttachments = [];

  if (!Array.isArray(attachments)) {
    return {
      visibleAttachments,

      decorativeAttachments,
    };
  }

  for (const attachment of attachments) {
    if (!attachment) {
      continue;
    }

    if (
      isDecorativeAttachment(
        attachment,
        presentation
      )
    ) {
      decorativeAttachments.push(
        attachment
      );
    } else {
      visibleAttachments.push(
        attachment
      );
    }
  }

  return {
    visibleAttachments,

    decorativeAttachments,
  };
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  buildEmailPresentation,

  groupPresentationAttachments,
};