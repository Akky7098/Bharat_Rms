import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  ArrowLeft,
  Mail,
  Reply,
  Forward,
  RefreshCw,
  Paperclip,
  Users,
  ShieldCheck,
  GitMerge,
  Search,
  X,
  ChevronUp,
  ChevronDown,
  Download,
  FileText,
  MessageSquare,
  Maximize2,
  Minimize2,
  Plus,
} from "lucide-react";

import {
  getBharatConnectCustomerTimeline,
  getBharatConnectCustomerContacts,
  getBharatConnectMessage,
  verifyBharatConnectCustomerContact,
  rematchBharatConnectCustomers,
  getBharatConnectAccounts,
  downloadBharatConnectAttachment,
  getBharatConnectErrorMessage,
  isLocalBharatConnect,
} from "../../services/bharatConnectService";

import BharatConnectChatComposer from "./BharatConnectChatComposer";

/* =========================================================
   CONFIGURATION
========================================================= */

const PAGE_SIZE = 25;
const REFRESH_INTERVAL = 45000;
const LIVE_REFRESH_DELAY = 700;

const CATEGORY_OPTIONS = [
  ["all", "All"],
  ["enquiry", "Enquiry"],
  ["quotation", "Quotation"],
  ["purchase_order", "Purchase Order"],
  ["dispatch", "Dispatch"],
  ["payment", "Payment"],
  ["quality", "Quality"],
  ["rejection", "Rejection"],
  ["documents", "Documents"],
  ["other", "Other"],
];

/* =========================================================
   HELPERS
========================================================= */

function getResult(response) {
  if (response?.success === false) {
    throw new Error(response.message || "Operation failed.");
  }

  return response?.data ?? response;
}

function rowId(row) {
  return String(row?.mailboxId ?? row?._id ?? "");
}

function messageKey(row) {
  return String(row?.messageId || rowId(row));
}

function formatAddress(person) {
  if (typeof person === "string") return person;

  const email =
    person?.email ||
    person?.emailAddress ||
    person?.address ||
    "";

  if (person?.name && email) {
    return `${person.name} (${email})`;
  }

  return email || person?.name || "";
}

function formatRecipients(people) {
  return Array.isArray(people)
    ? people.map(formatAddress).filter(Boolean).join(", ")
    : "";
}

function formatDate(value) {
  if (!value) return "";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "";

  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatTime(value) {
  if (!value) return "";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "";

  return date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dateKey(value) {
  if (!value) return "";

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toDateString()
    : "";
}

function formatFileSize(value) {
  const size = Number(value);

  if (!Number.isFinite(size) || size < 0) return "";

  if (size < 1024) return `${size} B`;

  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function initials(name) {
  return String(name || "Customer")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => word[0])
    .join("")
    .toUpperCase();
}

function validateTimelineCategory(result, category) {
  if (
    category !== "all" &&
    result?.category !== category
  ) {
    throw new Error(
      "Category filtering is unavailable. Restart the updated backend API."
    );
  }
}

function uniqueMessages(rows) {
  const known = new Set();

  return (Array.isArray(rows) ? rows : []).filter(row => {
    const key = messageKey(row);

    if (!key || known.has(key)) return false;

    known.add(key);

    return true;
  });
}

/* =========================================================
   SAFE SEARCH HIGHLIGHTING
========================================================= */

function Highlight({ text, search }) {
  const value = String(text || "");
  const term = String(search || "").trim();

  if (!term) return value;

  const escaped = term.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );

  const pattern = new RegExp(`(${escaped})`, "gi");

  return value.split(pattern).map((part, index) =>
    index % 2 === 1 ? (
      <mark className="bc-v2-highlight" key={index}>
        {part}
      </mark>
    ) : (
      <React.Fragment key={index}>
        {part}
      </React.Fragment>
    )
  );
}

/* =========================================================
   COMPACT CUSTOMER MESSAGE
========================================================= */

function EmailCard({
  row,
  view,
  customerId,
  search,
  selectedMatch,
  onCompose,
  writeEnabled,
}) {
  const message = row.message || row;
  const mailboxId = rowId(row);

  const outgoing = [
    "outgoing",
    "sent",
    "outbound",
  ].includes(String(row.direction || "").toLowerCase());

  const [expanded, setExpanded] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [error, setError] = useState("");

  const mountedRef = useRef(true);
  const requestRef = useRef(null);
  const promiseRef = useRef(null);
  const downloadBusyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
    };
  }, []);

  const fullMessage = details?.message || message;

  const senderAddress = formatAddress(fullMessage.from);

  const sender =
    fullMessage.from?.name ||
    senderAddress ||
    "Unknown sender";

  const recipients = formatRecipients(fullMessage.to);
  const cc = formatRecipients(fullMessage.cc);

  const recipientList = Array.isArray(fullMessage.to)
    ? fullMessage.to
    : [];

  const firstRecipient = recipientList[0];

  const recipientName =
    firstRecipient?.name ||
    formatAddress(firstRecipient);

  const extraRecipients = Math.max(
    0,
    recipientList.length - 1
  );

  const attachments = Array.isArray(details?.attachments)
    ? details.attachments
    : [];

  /* LOAD ORIGINAL EMAIL ON DEMAND */

  const loadDetails = async () => {
    if (details) return details;

    if (promiseRef.current) return promiseRef.current;

    const controller = new AbortController();

    requestRef.current = controller;

    setLoading(true);
    setError("");

    const request = (async () => {
      try {
        const result = getResult(
          await getBharatConnectMessage(mailboxId, {
            view,
            signal: controller.signal,
          })
        );

        if (!result?.message) {
          throw new Error("Email details are unavailable.");
        }

        if (
          mountedRef.current &&
          !controller.signal.aborted
        ) {
          setDetails(result);
        }

        return result;
      } finally {
        if (requestRef.current === controller) {
          requestRef.current = null;
          promiseRef.current = null;

          if (mountedRef.current) {
            setLoading(false);
          }
        }
      }
    })();

    promiseRef.current = request;

    return request;
  };

  const toggleDetails = async () => {
    if (expanded) {
      setExpanded(false);
      setShowOriginal(false);
      return;
    }

    setExpanded(true);

    try {
      await loadDetails();
    } catch (err) {
      if (
        mountedRef.current &&
        err?.name !== "AbortError" &&
        err?.code !== "ERR_CANCELED"
      ) {
        setError(getBharatConnectErrorMessage(err));
      }
    }
  };

  const compose = async mode => {
    if (!onCompose || loading) return;

    try {
      const result = await loadDetails();

      if (!mountedRef.current) return;

      await onCompose({
        mode,
        customerId,
        message: {
          ...result.message,
          mailboxId,
          accountId: row.accountId,
          threadId: row.threadId,
          direction: row.direction,
        },
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
      }
    }
  };

  /* AUTHORIZED ATTACHMENT DOWNLOAD */

  const download = async attachment => {
    const attachmentId =
      attachment._id ||
      attachment.id ||
      attachment.attachmentId;

    if (
      !attachmentId ||
      downloadBusyRef.current ||
      attachment.scanStatus === "blocked"
    ) {
      return;
    }

    downloadBusyRef.current = true;

    setDownloading(attachmentId);
    setError("");

    try {
      await downloadBharatConnectAttachment(
        attachmentId,
        attachment.originalFileName ||
          attachment.filename ||
          "attachment",
        { view }
      );
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
      }
    } finally {
      downloadBusyRef.current = false;

      if (mountedRef.current) {
        setDownloading(null);
      }
    }
  };

  /* CLEAN BUSINESS MESSAGE */

  const presentation =
    fullMessage.presentation ??
    message.presentation ??
    null;

  const originalBody =
    fullMessage.bodyText ||
    fullMessage.textBody ||
    "";

  const fallbackText =
    fullMessage.snippet ||
    message.snippet ||
    "";

  const preview =
    typeof presentation?.previewText === "string"
      ? presentation.previewText
      : fallbackText;

  const cleanBody =
    typeof presentation?.displayText === "string"
      ? presentation.displayText
      : originalBody || preview;

  const displayedText =
    expanded && details
      ? showOriginal
        ? originalBody || fallbackText
        : cleanBody
      : preview;

  /* ATTACHMENT PRESENTATION */

  const attachmentPresentation = details
    ? details.attachmentPresentation
    : row.attachmentPresentation;

  const visibleAttachments = Array.isArray(
    attachmentPresentation?.visibleAttachments
  )
    ? attachmentPresentation.visibleAttachments
    : attachments;

  const decorativeAttachments = Array.isArray(
    attachmentPresentation?.decorativeAttachments
  )
    ? attachmentPresentation.decorativeAttachments
    : [];

  const availableAttachments =
    expanded && showOriginal
      ? attachments
      : visibleAttachments;

  const displayedAttachments = expanded
    ? availableAttachments
    : availableAttachments.slice(0, 2);

  const knownTotal = attachmentPresentation?.totalCount;

  const attachmentTotal = details
    ? attachments.length
    : knownTotal != null &&
      Number.isFinite(Number(knownTotal))
    ? Math.max(0, Number(knownTotal))
    : Math.max(
        Number(message.attachmentCount) || 0,
        visibleAttachments.length +
          decorativeAttachments.length
      );

  const hasAttachments =
    message.hasAttachments || attachmentTotal > 0;

  const remainingAttachments = Math.max(
    0,
    attachmentTotal -
      decorativeAttachments.length -
      displayedAttachments.length
  );

  const moreAttachments =
    !expanded &&
    (
      remainingAttachments > 0 ||
      attachmentPresentation?.hasMore ||
      (hasAttachments && attachmentTotal === 0)
    );

  return (
    <article
      data-mailbox-id={mailboxId}
      className={[
        "bc-email-bubble",
        "bc-email-v2",
        "bc-md-message",
        "bc-compact-message",
        outgoing
          ? "bc-email-outgoing"
          : "bc-email-incoming",
        expanded ? "bc-md-expanded" : "",
        selectedMatch ? "bc-email-search-selected" : "",
      ].join(" ")}
    >
      {/* COMPACT SENDER HEADER */}

      <div className="bc-md-message-header">
        <div className="bc-md-sender-info">
          <strong title={senderAddress || sender}>
            <Highlight text={sender} search={search} />
          </strong>

          {recipientName && (
            <span
              className="bc-md-recipient"
              title={recipients}
            >
              To {recipientName}
              {extraRecipients > 0
                ? ` +${extraRecipients}`
                : ""}
            </span>
          )}

          {!outgoing && row.isUnread && (
            <span
              className="bc-v2-unread-dot"
              title="Unread email"
            />
          )}
        </div>

        <time
          className="bc-md-message-time"
          dateTime={row.internalDate || undefined}
        >
          {formatTime(row.internalDate)}
        </time>
      </div>

      <button
        type="button"
        className="bc-md-subject"
        title={fullMessage.subject || "(No subject)"}
        aria-expanded={expanded}
        onClick={toggleDetails}
      >
        <span>
          <Highlight
            text={fullMessage.subject || "(No subject)"}
            search={search}
          />
        </span>

        {expanded
          ? <ChevronUp size={14} />
          : <ChevronDown size={14} />}
      </button>

      {expanded && details && showOriginal && (
        <div className="bc-v2-addresses">
          {senderAddress && (
            <div>
              <span>From</span>
              <div>{senderAddress}</div>
            </div>
          )}

          {recipients && (
            <div>
              <span>To</span>
              <div>{recipients}</div>
            </div>
          )}

          {cc && (
            <div>
              <span>CC</span>
              <div>{cc}</div>
            </div>
          )}
        </div>
      )}

      {displayedText && (
        <div
          className={[
            "bc-md-message-text",
            expanded
              ? "bc-md-message-full"
              : "bc-md-message-preview",
          ].join(" ")}
        >
          <Highlight
            text={displayedText}
            search={search}
          />
        </div>
      )}

      {expanded && loading && !details && (
        <div className="bc-md-note" role="status">
          Loading email...
        </div>
      )}

      {expanded && details && (
        presentation?.hasPartialSource ||
        (
          fullMessage.parseStatus &&
          fullMessage.parseStatus !== "parsed"
        ) ||
        (showOriginal && !originalBody)
      ) && (
        <div className="bc-md-note">
          Complete email text may not be available.
        </div>
      )}

      {/* DOCUMENTS */}

      {displayedAttachments.length > 0 && (
        <div className="bc-md-files">
          {displayedAttachments.map((attachment, index) => {
            const id =
              attachment._id ||
              attachment.id ||
              attachment.attachmentId;

            const filename =
              attachment.originalFileName ||
              attachment.filename ||
              "Attachment";

            const blocked =
              attachment.scanStatus === "blocked";

            const isDownloading =
              downloading != null &&
              String(downloading) === String(id);

            return (
              <button
                type="button"
                key={id || index}
                className="bc-md-file"
                disabled={
                  !id ||
                  blocked ||
                  Boolean(downloading)
                }
                title={blocked
                  ? "Attachment blocked"
                  : filename}
                onClick={() => download(attachment)}
              >
                <span className="bc-md-file-icon">
                  <FileText size={17} />
                </span>

                <span className="bc-md-file-info">
                  <strong>{filename}</strong>

                  <small>
                    {blocked
                      ? "Blocked"
                      : isDownloading
                      ? "Downloading..."
                      : attachment.sizeBytes != null
                      ? formatFileSize(attachment.sizeBytes)
                      : "Download"}
                  </small>
                </span>

                <Download size={14} />
              </button>
            );
          })}
        </div>
      )}

      {moreAttachments && (
        <button
          type="button"
          className="bc-md-more-files"
          disabled={loading}
          onClick={toggleDetails}
        >
          <Paperclip size={13} />

          {attachmentPresentation?.hasMore
            ? "More attachments"
            : remainingAttachments > 0
            ? `+${remainingAttachments} more files`
            : "View attachments"}
        </button>
      )}

      {expanded &&
        details &&
        hasAttachments &&
        !attachments.length && (
          <div className="bc-md-note">
            Attachment metadata is unavailable.
          </div>
        )}

      {expanded &&
        details &&
        !showOriginal &&
        (
          presentation?.hasHiddenContent ||
          decorativeAttachments.length > 0
        ) && (
          <div className="bc-md-note">
            Signatures, quoted content or inline images
            may be hidden.
          </div>
        )}

      {error && (
        <div className="bc-v2-email-error" role="alert">
          {error}

          {!details && expanded && (
            <button
              type="button"
              className="bc-v2-text-action"
              disabled={loading}
              onClick={async () => {
                try {
                  await loadDetails();
                } catch (err) {
                  if (mountedRef.current) {
                    setError(
                      getBharatConnectErrorMessage(err)
                    );
                  }
                }
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* MESSAGE ACTIONS */}

      <div className="bc-md-actions">
        <button
          type="button"
          className="bc-v2-text-action"
          disabled={loading}
          onClick={toggleDetails}
        >
          {expanded ? "Show less" : "Read email"}
        </button>

        {expanded && details && (
          <button
            type="button"
            className="bc-v2-text-action"
            aria-pressed={showOriginal}
            onClick={() => setShowOriginal(value => !value)}
          >
            {showOriginal
              ? "Clean view"
              : "Original & recipients"}
          </button>
        )}

        <div className="bc-v2-email-action-spacer" />

        {onCompose && (
          <>
            <button
              type="button"
              className="bc-v2-text-action"
              disabled={loading}
              title={writeEnabled
                ? "Reply"
                : "Open reply; sending disabled"}
              onClick={() => compose("reply")}
            >
              <Reply size={14} />
              <span>Reply</span>
            </button>

            <button
              type="button"
              className="bc-v2-text-action"
              disabled={loading}
              title={writeEnabled
                ? "Forward"
                : "Open forward; sending disabled"}
              onClick={() => compose("forward")}
            >
              <Forward size={14} />
              <span>Forward</span>
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/* =========================================================
   CUSTOMER CONTACTS AND VERIFIED MATCHING
========================================================= */

function CustomerContacts({
  customerId,
  name,
  identityActionsEnabled,
  onChanged,
}) {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [verifyingId, setVerifyingId] = useState(null);

  const [accounts, setAccounts] = useState([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [accountsLoading, setAccountsLoading] = useState(false);

  const [accountId, setAccountId] = useState("");

  const [rematching, setRematching] = useState(false);
  const [rematchCursor, setRematchCursor] = useState(null);
  const [rematchResult, setRematchResult] = useState(null);

  const mountedRef = useRef(true);
  const busyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    setError("");

    async function load() {
      try {
        const result = getResult(
          await getBharatConnectCustomerContacts(
            customerId,
            { limit: 50 },
            { signal: controller.signal }
          )
        );

        if (!controller.signal.aborted) {
          setContacts(
            Array.isArray(result)
              ? result
              : result?.items ?? result?.contacts ?? []
          );
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(getBharatConnectErrorMessage(err));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    load();

    return () => controller.abort();
  }, [customerId, refresh]);

  const verifyContact = async contact => {
    const id = contact._id ?? contact.id;
    const email = contact.emailAddress ?? contact.email;

    if (
      !identityActionsEnabled ||
      busyRef.current ||
      !id ||
      !email ||
      contact.verificationStatus === "verified"
    ) {
      return;
    }

    if (!window.confirm(
      `Verify ${email} as a contact for ${name}?\n\n` +
      "Confirm this address using trusted customer information."
    )) {
      return;
    }

    busyRef.current = true;

    setVerifyingId(id);
    setError("");
    setNotice("");

    try {
      getResult(
        await verifyBharatConnectCustomerContact(id)
      );

      if (mountedRef.current) {
        setRematchCursor(null);
        setRematchResult(null);
        setNotice("Customer contact verified.");
        setRefresh(value => value + 1);
        onChanged?.();
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setVerifyingId(null);
      }
    }
  };

  const loadAccounts = async () => {
    if (!identityActionsEnabled || busyRef.current) return;

    busyRef.current = true;

    setAccountsLoading(true);
    setError("");

    try {
      const result = getResult(
        await getBharatConnectAccounts()
      );

      const rows = Array.isArray(result)
        ? result
        : result?.accounts ?? result?.items ?? [];

      const available = rows.filter(account =>
        account.businessUseApproved === true &&
        account.syncEnabled === true &&
        account.connectionStatus === "connected"
      );

      if (mountedRef.current) {
        setAccounts(available);
        setAccountsLoaded(true);

        setAccountId(previous =>
          available.some(account =>
            String(account._id ?? account.id) ===
            String(previous)
          )
            ? previous
            : available.length === 1
            ? String(available[0]._id ?? available[0].id)
            : ""
        );

        setRematchCursor(null);
        setRematchResult(null);

        if (!available.length) {
          setNotice("No approved Gmail accounts found.");
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setAccountsLoading(false);
      }
    }
  };

  const rematchEmails = async (continueScan = false) => {
    if (
      !identityActionsEnabled ||
      !accountId ||
      busyRef.current
    ) {
      return;
    }

    if (
      !continueScan &&
      !window.confirm(
        "Match a batch of existing emails for this Gmail account?\n\n" +
        "This may affect any verified customer. No emails will be sent or downloaded."
      )
    ) {
      return;
    }

    busyRef.current = true;

    setRematching(true);
    setError("");
    setNotice("");

    try {
      const result = getResult(
        await rematchBharatConnectCustomers({
          accountId,
          ...(continueScan && rematchCursor
            ? { afterId: rematchCursor }
            : {}),
        })
      );

      if (!mountedRef.current) return;

      setRematchCursor(result?.nextAfterId ?? null);

      setRematchResult(previous => {
        const base =
          continueScan && previous
            ? previous
            : {
                processed: 0,
                matched: 0,
                unmatched: 0,
                skipped: 0,
              };

        return {
          processed:
            base.processed + Number(result.processed || 0),

          matched:
            base.matched + Number(result.matched || 0),

          unmatched:
            base.unmatched + Number(result.unmatched || 0),

          skipped:
            base.skipped + Number(result.skipped || 0),

          completed:
            result.completed === true ||
            !result.nextAfterId,
        };
      });

      setNotice("Email matching batch completed.");
      onChanged?.();
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setRematching(false);
      }
    }
  };

  const actionBusy =
    accountsLoading ||
    rematching ||
    Boolean(verifyingId);

  return (
    <div className="bc-v2-contacts-panel">
      <div className="bc-v2-contacts-heading">
        <h3>Customer contacts</h3>

        <button
          type="button"
          className="bc-icon-button bc-v2-icon"
          aria-label="Refresh contacts"
          disabled={loading || actionBusy}
          onClick={() => setRefresh(value => value + 1)}
        >
          <RefreshCw
            size={17}
            className={loading ? "bc-v2-spin" : ""}
          />
        </button>
      </div>

      {error && (
        <div className="bc-error" role="alert">{error}</div>
      )}

      {notice && (
        <div className="bc-warning" role="status">{notice}</div>
      )}

      {loading && (
        <p className="bc-muted">Loading contacts...</p>
      )}

      {!loading && !contacts.length && !error && (
        <div className="bc-v2-contacts-empty">
          <Users size={25} />
          <strong>No contacts available</strong>
        </div>
      )}

      <div className="bc-v2-contact-list">
        {contacts.map(contact => {
          const id = contact._id ?? contact.id;

          const verified =
            contact.verificationStatus === "verified";

          const email =
            contact.emailAddress || contact.email || "";

          return (
            <div className="bc-v2-contact-row" key={id}>
              <span className="bc-avatar bc-avatar-0">
                {initials(contact.contactName || email)}
              </span>

              <div className="bc-v2-contact-info">
                <strong>
                  {contact.contactName || email || "Contact"}
                </strong>

                <span>{email}</span>

                {contact.department &&
                  contact.department !== "unknown" && (
                    <small>{contact.department}</small>
                  )}
              </div>

              <div className="bc-v2-contact-status">
                <span
                  className={`bc-v2-verification ${
                    verified ? "verified" : "unverified"
                  }`}
                >
                  {verified && <ShieldCheck size={13} />}

                  {verified ? "Verified" : "Unverified"}
                </span>

                {!verified && identityActionsEnabled && (
                  <button
                    type="button"
                    className="bc-button bc-button-secondary"
                    disabled={actionBusy}
                    onClick={() => verifyContact(contact)}
                  >
                    {verifyingId === id
                      ? "Verifying..."
                      : "Verify"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {contacts.length === 50 && (
        <p className="bc-muted">
          Showing up to 50 contacts.
        </p>
      )}

      {identityActionsEnabled && (
        <section className="bc-v2-rematch-panel">
          <h3>
            <GitMerge size={18} />
            Match existing emails
          </h3>

          <button
            type="button"
            className="bc-button bc-button-secondary"
            disabled={actionBusy}
            onClick={loadAccounts}
          >
            <RefreshCw size={15} />

            {accountsLoading
              ? "Loading accounts..."
              : "Load Gmail accounts"}
          </button>

          {accountsLoaded && accounts.length > 0 && (
            <div className="bc-toolbar">
              <select
                className="bc-input"
                value={accountId}
                disabled={actionBusy}
                aria-label="Gmail account for matching"
                onChange={event => {
                  setAccountId(event.target.value);
                  setRematchCursor(null);
                  setRematchResult(null);
                }}
              >
                <option value="">Select Gmail account</option>

                {accounts.map(account => (
                  <option
                    key={account._id ?? account.id}
                    value={account._id ?? account.id}
                  >
                    {account.emailAddress}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="bc-button bc-button-primary"
                disabled={!accountId || actionBusy}
                onClick={() =>
                  rematchEmails(Boolean(rematchCursor))
                }
              >
                <GitMerge size={15} />

                {rematching
                  ? "Matching..."
                  : rematchCursor
                  ? "Match next batch"
                  : "Start matching"}
              </button>
            </div>
          )}

          {rematchResult && (
            <div className="bc-v2-import-stats">
              {[
                ["Processed", rematchResult.processed],
                ["Matched", rematchResult.matched],
                ["Unmatched", rematchResult.unmatched],
                ["Skipped", rematchResult.skipped],
              ].map(([label, value]) => (
                <div key={label}>
                  <strong>{value}</strong>
                  <span>{label}</span>
                </div>
              ))}

              {rematchResult.completed && (
                <p className="bc-muted">Matching completed.</p>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/* =========================================================
   CUSTOMER CHAT WORKSPACE
========================================================= */

function TimelineWorkspace({
  customer,
  userKey,
  view,
  isAdmin,
  onCompose,
  onBack,
  onRefreshCustomers,
  writeEnabled,
  liveSignal,
  liveStatus,
}) {
  const customerId = customer?._id ?? customer?.id;

  const name =
    customer?.companyName ||
    customer?.customerName ||
    customer?.name ||
    "Customer";

  const [tab, setTab] = useState("timeline");
  const [category, setCategory] = useState("all");

  const [messages, setMessages] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const [error, setError] = useState("");
  const [refreshNotice, setRefreshNotice] = useState("");

  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [conversationSearch, setConversationSearch] =
    useState("");

  const [selectedMatchId, setSelectedMatchId] =
    useState(null);

  const [olderLoaded, setOlderLoaded] = useState(false);
  const [updatesAvailable, setUpdatesAvailable] =
    useState(false);

  const [newlyVisibleCount, setNewlyVisibleCount] =
    useState(0);

  const workspaceRef = useRef(null);
  const streamRef = useRef(null);
  const searchInputRef = useRef(null);

  const contextRef = useRef(null);
  const scrollJobRef = useRef(null);

  const lastSignalRef = useRef(liveSignal?.sequence || 0);

  const [focusMode, setFocusMode] = useState(false);

  const identityActionsEnabled =
    isAdmin && isLocalBharatConnect;

  const orderedMessages = [...messages].reverse();

  const searching = search.trim() !== conversationSearch;

  const categoryLabel =
    CATEGORY_OPTIONS.find(([key]) => key === category)?.[1] ||
    "All";

  /* =======================================================
     FULL WORKSPACE FOCUS MODE

     Maximize the parent containing BOTH customers
     and the conversation.

     Changing customer does not exit fullscreen.
  ======================================================= */

  const getChatWorkspace = () =>
    workspaceRef.current?.closest(".bc-chat-layout");

  useEffect(() => {
    const syncFullscreen = () => {
      const element =
        workspaceRef.current?.closest(".bc-chat-layout");

      setFocusMode(
        Boolean(
          element &&
          document.fullscreenElement === element
        )
      );
    };

    syncFullscreen();

    document.addEventListener(
      "fullscreenchange",
      syncFullscreen
    );

    return () => {
      document.removeEventListener(
        "fullscreenchange",
        syncFullscreen
      );
    };
  }, []);

  const leaveFocusMode = async () => {
    const element = getChatWorkspace();

    if (
      element &&
      document.fullscreenElement === element
    ) {
      try {
        await document.exitFullscreen();
      } catch {
        return false;
      }
    }

    return true;
  };

  const toggleFocusMode = async () => {
    const element = getChatWorkspace();

    if (!element) return;

    try {
      if (document.fullscreenElement === element) {
        await document.exitFullscreen();
      } else if (element.requestFullscreen) {
        await element.requestFullscreen();
      } else {
        setRefreshNotice(
          "Fullscreen is unavailable in this browser."
        );
      }
    } catch {
      setRefreshNotice("Unable to open fullscreen.");
    }
  };

  const handleCompose = async payload => {
    if (await leaveFocusMode()) {
      return onCompose?.(payload);
    }
  };

  /* DEBOUNCED SEARCH */

  useEffect(() => {
    const timer = setTimeout(() => {
      setConversationSearch(search.trim());
    }, 300);

    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!newlyVisibleCount) return undefined;

    const timer = setTimeout(
      () => setNewlyVisibleCount(0),
      8000
    );

    return () => clearTimeout(timer);
  }, [newlyVisibleCount]);

  /* =======================================================
     SERVER PAGINATION AND LIVE REFRESH
  ======================================================= */

  useEffect(() => {
    if (!customerId || tab !== "timeline") {
      return undefined;
    }

    const context = {
      controller: new AbortController(),
      busy: false,
      initialized: false,
      olderLoaded: false,
      pending: false,
      pendingChange: false,
      timer: null,
      latestKeys: new Set(),
      requestLatest: null,
      finish: null,
    };

    contextRef.current = context;

    const active = () =>
      contextRef.current === context &&
      !context.controller.signal.aborted;

    scrollJobRef.current = null;

    setMessages([]);
    setNextCursor(null);
    setSelectedMatchId(null);
    setLoading(true);
    setLoadingMore(false);
    setOlderLoaded(false);
    setUpdatesAvailable(false);
    setNewlyVisibleCount(0);
    setError("");
    setRefreshNotice("");

    const nearBottom = () => {
      const stream = streamRef.current;

      if (!stream) return true;

      return (
        stream.scrollHeight -
        stream.scrollTop -
        stream.clientHeight
      ) <= 160;
    };

    const canAutoRefresh = () =>
      !document.hidden &&
      !context.olderLoaded &&
      !conversationSearch &&
      nearBottom();

    function schedule() {
      if (
        !active() ||
        !context.initialized ||
        context.busy ||
        !context.pending ||
        context.timer
      ) {
        return;
      }

      if (!canAutoRefresh()) {
        if (context.pendingChange) {
          setUpdatesAvailable(true);
        }

        return;
      }

      context.timer = setTimeout(() => {
        context.timer = null;

        if (
          !active() ||
          !context.pending ||
          context.busy
        ) {
          return;
        }

        if (!canAutoRefresh()) {
          if (context.pendingChange) {
            setUpdatesAvailable(true);
          }

          return;
        }

        loadLatest(true);
      }, LIVE_REFRESH_DELAY);
    }

    context.requestLatest = (event = "change") => {
      if (!active()) return;

      context.pending = true;

      if (event === "change") {
        context.pendingChange = true;
      }

      if (
        !canAutoRefresh() &&
        context.pendingChange
      ) {
        setUpdatesAvailable(true);
      }

      schedule();
    };

    context.finish = () => {
      context.busy = false;

      if (active()) schedule();
    };

    async function loadLatest(silent = false) {
      if (!active() || context.busy) return;

      if (silent && !canAutoRefresh()) {
        context.pending = true;

        if (context.pendingChange) {
          setUpdatesAvailable(true);
        }

        return;
      }

      const triggeredByChange = context.pendingChange;

      context.pending = false;
      context.pendingChange = false;
      context.busy = true;

      try {
        const result = getResult(
          await getBharatConnectCustomerTimeline(
            customerId,
            {
              view,
              category,
              search: conversationSearch,
              limit: PAGE_SIZE,
            },
            {
              signal: context.controller.signal,
            }
          )
        );

        if (!active()) return;

        validateTimelineCategory(result, category);

        const rows = uniqueMessages(
          Array.isArray(result)
            ? result
            : result?.items ?? result?.messages ?? []
        );

        if (silent && !canAutoRefresh()) {
          context.pending = true;

          context.pendingChange =
            context.pendingChange || triggeredByChange;

          if (context.pendingChange) {
            setUpdatesAvailable(true);
          }

          return;
        }

        if (silent) {
          const added = rows.filter(row =>
            !context.latestKeys.has(messageKey(row))
          ).length;

          if (added > 0) {
            setNewlyVisibleCount(added);
          }
        }

        context.latestKeys = new Set(rows.map(messageKey));

        scrollJobRef.current = { type: "bottom" };

        setMessages(rows);

        setNextCursor(result?.nextCursor ?? null);

        if (
          !silent &&
          conversationSearch &&
          rows.length > 0
        ) {
          setSelectedMatchId(rowId(rows[0]));
        }

        setError("");
        setRefreshNotice("");
        setUpdatesAvailable(false);
      } catch (err) {
        if (active()) {
          if (silent) {
            setRefreshNotice(
              "Automatic refresh unavailable."
            );
          } else {
            setError(getBharatConnectErrorMessage(err));
          }
        }
      } finally {
        context.initialized = true;

        if (active()) {
          setLoading(false);
        }

        context.finish();
      }
    }

    loadLatest();

    const interval = setInterval(
      () => context.requestLatest("poll"),
      REFRESH_INTERVAL
    );

    const onVisibility = () => {
      if (!document.hidden) {
        context.requestLatest("ready");
      }
    };

    document.addEventListener(
      "visibilitychange",
      onVisibility
    );

    return () => {
      context.controller.abort();

      clearInterval(interval);
      clearTimeout(context.timer);

      document.removeEventListener(
        "visibilitychange",
        onVisibility
      );

      if (contextRef.current === context) {
        contextRef.current = null;
      }
    };
  }, [
    customerId,
    view,
    tab,
    refresh,
    conversationSearch,
    category,
  ]);

  /* SHARED LIVE UPDATE SIGNAL */

  useEffect(() => {
    const sequence = liveSignal?.sequence || 0;

    if (sequence === lastSignalRef.current) return;

    lastSignalRef.current = sequence;

    if (tab === "timeline") {
      contextRef.current?.requestLatest?.(
        liveSignal?.event || "change"
      );
    }
  }, [liveSignal, tab]);

  /* LOAD OLDER EMAILS */

  const loadOlderMessages = async () => {
    const context = contextRef.current;

    if (
      !context ||
      context.busy ||
      !nextCursor ||
      loading ||
      loadingMore ||
      searching
    ) {
      return;
    }

    context.busy = true;

    setLoadingMore(true);
    setError("");

    const active = () =>
      contextRef.current === context &&
      !context.controller.signal.aborted;

    try {
      const result = getResult(
        await getBharatConnectCustomerTimeline(
          customerId,
          {
            view,
            category,
            cursor: nextCursor,
            search: conversationSearch,
            limit: PAGE_SIZE,
          },
          {
            signal: context.controller.signal,
          }
        )
      );

      if (!active()) return;

      validateTimelineCategory(result, category);

      const rows = uniqueMessages(
        Array.isArray(result)
          ? result
          : result?.items ?? result?.messages ?? []
      );

      const followingCursor = result?.nextCursor ?? null;

      if (
        followingCursor &&
        followingCursor === nextCursor
      ) {
        throw new Error(
          "Conversation cursor did not advance."
        );
      }

      const stream = streamRef.current;

      if (stream) {
        scrollJobRef.current = {
          type: "prepend",
          height: stream.scrollHeight,
          top: stream.scrollTop,
        };
      }

      setMessages(current =>
        uniqueMessages([...current, ...rows])
      );

      setNextCursor(followingCursor);

      context.olderLoaded = true;

      setOlderLoaded(true);

      if (context.pendingChange) {
        setUpdatesAvailable(true);
      }
    } catch (err) {
      if (active()) {
        setError(getBharatConnectErrorMessage(err));
      }
    } finally {
      if (active()) {
        setLoadingMore(false);
      }

      context.finish?.();
    }
  };

  /* PRESERVE SCROLL POSITION */

  useLayoutEffect(() => {
    const stream = streamRef.current;
    const job = scrollJobRef.current;

    if (!stream || !job) return;

    if (job.type === "bottom") {
      stream.scrollTop = stream.scrollHeight;
    }

    if (job.type === "prepend") {
      stream.scrollTop =
        job.top +
        (stream.scrollHeight - job.height);
    }

    scrollJobRef.current = null;
  }, [messages]);

  /* SEARCH NAVIGATION */

  const currentMatchIndex = orderedMessages.findIndex(
    row => rowId(row) === selectedMatchId
  );

  const moveMatch = direction => {
    if (
      !conversationSearch ||
      searching ||
      loading ||
      currentMatchIndex < 0
    ) {
      return;
    }

    const nextIndex = currentMatchIndex + direction;

    if (
      nextIndex < 0 ||
      nextIndex >= orderedMessages.length
    ) {
      return;
    }

    const id = rowId(orderedMessages[nextIndex]);

    setSelectedMatchId(id);

    const stream = streamRef.current;

    if (!stream) return;

    const target = Array.from(
      stream.querySelectorAll("[data-mailbox-id]")
    ).find(element => element.dataset.mailboxId === id);

    if (target) {
      stream.scrollTo({
        top:
          stream.scrollTop +
          target.getBoundingClientRect().top -
          stream.getBoundingClientRect().top -
          12,
        behavior: "smooth",
      });
    }
  };

  const changeCategory = next => {
    if (next === category) return;

    contextRef.current?.controller.abort();

    scrollJobRef.current = null;

    setMessages([]);
    setNextCursor(null);
    setLoading(true);
    setLoadingMore(false);
    setError("");
    setRefreshNotice("");
    setUpdatesAvailable(false);
    setSelectedMatchId(null);
    setCategory(next);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setSearch("");
    setConversationSearch("");
    setSelectedMatchId(null);
  };

  const refreshConversation = () => {
    setRefresh(value => value + 1);
  };

  const returnToLatest = () => {
    closeSearch();
    refreshConversation();
  };

  const customerChanged = () => {
    refreshConversation();
    onRefreshCustomers?.();
  };

  const liveConnected = liveStatus === "connected";

  const statusLabel =
    liveStatus === "authentication_required"
      ? "Session renewal required"
      : liveConnected
      ? "Live"
      : liveStatus === "reconnecting"
      ? "Reconnecting..."
      : "Automatic refresh enabled";

  /* =======================================================
     RENDER
  ======================================================= */

  return (
    <div
      ref={workspaceRef}
      className="bc-timeline bc-timeline-v2 bc-md-timeline bc-compact-timeline"
    >
      {/* CUSTOMER HEADER */}

      <header className="bc-conversation-header bc-v2-conversation-header">
        <button
          type="button"
          className="bc-v2-icon bc-v2-back"
          aria-label="Back to customers"
          onClick={() => onBack?.()}
        >
          <ArrowLeft size={19} />
        </button>

        <div className="bc-avatar bc-v2-header-avatar">
          {initials(name)}
        </div>

        <div className="bc-v2-conversation-identity">
          <h2 title={name}>{name}</h2>
        </div>

        <div className="bc-v2-header-actions">
          <button
            type="button"
            className={`bc-v2-icon ${
              searchOpen ? "is-active" : ""
            }`}
            title="Search conversation"
            aria-label="Search conversation"
            aria-expanded={searchOpen}
            onClick={() => {
              if (searchOpen) {
                closeSearch();
              } else {
                setTab("timeline");
                setSearchOpen(true);
              }
            }}
          >
            <Search size={19} />
          </button>

          {onCompose && (
            <button
              type="button"
              className="bc-v2-icon"
              title="Advanced email composer"
              aria-label="Advanced email composer"
              onClick={() => handleCompose({
                mode: "compose",
                customerId,
              })}
            >
              <Plus size={19} />
            </button>
          )}

          <button
            type="button"
            className="bc-v2-icon"
            title={focusMode
              ? "Exit fullscreen"
              : "Expand customer workspace"}
            aria-label={focusMode
              ? "Exit fullscreen"
              : "Expand customer workspace"}
            aria-pressed={focusMode}
            onClick={toggleFocusMode}
          >
            {focusMode
              ? <Minimize2 size={19} />
              : <Maximize2 size={19} />}
          </button>

          <button
            type="button"
            className="bc-v2-icon"
            title="Refresh conversation"
            aria-label="Refresh conversation"
            disabled={
              tab !== "timeline" ||
              loading ||
              loadingMore
            }
            onClick={refreshConversation}
          >
            <RefreshCw
              size={18}
              className={loading ? "bc-v2-spin" : ""}
            />
          </button>
        </div>
      </header>

      {/* COMPACT CONVERSATION TABS */}

      <nav
        className="bc-v2-conversation-tabs"
        aria-label="Customer conversation views"
      >
        <button
          type="button"
          className={tab === "timeline" ? "active" : ""}
          aria-pressed={tab === "timeline"}
          onClick={() => setTab("timeline")}
        >
          <MessageSquare size={15} />
          Chat
        </button>

        {isAdmin && (
          <button
            type="button"
            className={tab === "contacts" ? "active" : ""}
            aria-pressed={tab === "contacts"}
            onClick={() => {
              closeSearch();
              setTab("contacts");
            }}
          >
            <Users size={15} />
            Contacts
          </button>
        )}

        {tab === "timeline" && (
          <span className="bc-v2-loaded-count">
            {loading
              ? "Loading..."
              : `${messages.length}${nextCursor ? "+" : ""} emails`}
          </span>
        )}
      </nav>

      {/* CATEGORY FILTERS */}

      {tab === "timeline" && (
        <nav
          className="bc-md-category-bar"
          aria-label="Filter customer emails"
        >
          {CATEGORY_OPTIONS.map(([key, label]) => (
            <button
              type="button"
              key={key}
              className="bc-md-category-filter"
              aria-pressed={category === key}
              onClick={() => changeCategory(key)}
            >
              {label}
            </button>
          ))}
        </nav>
      )}

      {/* CONVERSATION SEARCH */}

      {searchOpen && tab === "timeline" && (
        <div className="bc-v2-conversation-search">
          <Search size={17} />

          <input
            ref={searchInputRef}
            type="search"
            placeholder="Search conversation..."
            aria-label="Search customer emails"
            maxLength={200}
            value={search}
            onChange={event => setSearch(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape") {
                closeSearch();
              }

              if (event.key === "Enter") {
                event.preventDefault();

                moveMatch(event.shiftKey ? -1 : 1);
              }
            }}
          />

          {conversationSearch && (
            <>
              <span className="bc-v2-match-count">
                {loading || searching
                  ? "Searching..."
                  : messages.length
                  ? `${currentMatchIndex + 1}/${messages.length}${
                      nextCursor ? "+" : ""
                    }`
                  : "0 matches"}
              </span>

              <button
                type="button"
                className="bc-v2-search-nav"
                aria-label="Previous search result"
                disabled={
                  loading ||
                  searching ||
                  currentMatchIndex <= 0
                }
                onClick={() => moveMatch(-1)}
              >
                <ChevronUp size={17} />
              </button>

              <button
                type="button"
                className="bc-v2-search-nav"
                aria-label="Next search result"
                disabled={
                  loading ||
                  searching ||
                  currentMatchIndex < 0 ||
                  currentMatchIndex >= orderedMessages.length - 1
                }
                onClick={() => moveMatch(1)}
              >
                <ChevronDown size={17} />
              </button>
            </>
          )}

          <button
            type="button"
            className="bc-v2-search-nav"
            aria-label="Close search"
            onClick={closeSearch}
          >
            <X size={18} />
          </button>
        </div>
      )}

      {tab === "contacts" && isAdmin ? (
        <CustomerContacts
          customerId={customerId}
          name={name}
          identityActionsEnabled={identityActionsEnabled}
          onChanged={customerChanged}
        />
      ) : (
        <>
          {/* MESSAGE STREAM */}

          <div
            ref={streamRef}
            className="bc-message-stream bc-v2-message-stream"
            onScroll={() => {
              const stream = streamRef.current;
              const context = contextRef.current;

              if (
                !stream ||
                !context?.pending ||
                olderLoaded ||
                conversationSearch
              ) {
                return;
              }

              const distance =
                stream.scrollHeight -
                stream.scrollTop -
                stream.clientHeight;

              if (distance <= 160) {
                context.requestLatest?.("ready");
              }
            }}
          >
            {error && (
              <div className="bc-v2-timeline-error" role="alert">
                {error}

                <button
                  type="button"
                  onClick={refreshConversation}
                >
                  Retry
                </button>
              </div>
            )}

            {loading && (
              <div className="bc-v2-chat-loading">
                <div />
                <div />
                <div />
              </div>
            )}

            {!loading && nextCursor && (
              <div className="bc-v2-load-older">
                <button
                  type="button"
                  disabled={loadingMore || searching}
                  onClick={loadOlderMessages}
                >
                  <ChevronUp size={14} />

                  {loadingMore
                    ? "Loading..."
                    : conversationSearch
                    ? "Older matches"
                    : "Older messages"}
                </button>
              </div>
            )}

            {!loading &&
              !searching &&
              !orderedMessages.length &&
              !error && (
                <div className="bc-v2-timeline-empty">
                  {conversationSearch
                    ? <Search size={28} />
                    : <Mail size={28} />}

                  <h3>
                    {conversationSearch
                      ? "No matching emails"
                      : category !== "all"
                      ? `No ${categoryLabel.toLowerCase()} emails`
                      : "No conversations yet"}
                  </h3>

                  {category !== "all" && (
                    <button
                      type="button"
                      className="bc-button bc-button-secondary"
                      onClick={() => changeCategory("all")}
                    >
                      Show all emails
                    </button>
                  )}
                </div>
              )}

            {!loading && orderedMessages.map((row, index) => {
              const previous = orderedMessages[index - 1];

              const day = dateKey(row.internalDate);

              const showDate =
                !previous ||
                day !== dateKey(previous.internalDate);

              return (
                <React.Fragment
                  key={`${rowId(row)}:${row.messageId || ""}`}
                >
                  {showDate && day && (
                    <div className="bc-v2-date-separator">
                      <span>{formatDate(row.internalDate)}</span>
                    </div>
                  )}

                  <EmailCard
                    row={row}
                    view={view}
                    customerId={customerId}
                    search={conversationSearch}
                    selectedMatch={
                      Boolean(conversationSearch) &&
                      selectedMatchId === rowId(row)
                    }
                    onCompose={
                      onCompose ? handleCompose : undefined
                    }
                    writeEnabled={writeEnabled}
                  />
                </React.Fragment>
              );
            })}
          </div>

          {/* LIVE STATUS - COMPACT */}

          <footer className="bc-conversation-footer bc-v2-conversation-footer">
            <div
              className="bc-v2-refresh-status"
              aria-live="polite"
            >
              {refreshNotice ? (
                <span>{refreshNotice}</span>
              ) : updatesAvailable ? (
                <button
                  type="button"
                  className="bc-v2-text-action"
                  onClick={returnToLatest}
                >
                  <RefreshCw size={13} />
                  New updates · View latest
                </button>
              ) : olderLoaded || conversationSearch ? (
                <button
                  type="button"
                  className="bc-v2-text-action"
                  onClick={returnToLatest}
                >
                  Return to latest
                </button>
              ) : newlyVisibleCount > 0 ? (
                <span>
                  <i className="bc-v2-status-dot" />
                  {newlyVisibleCount} additional email(s)
                </span>
              ) : (
                <span>
                  {liveConnected && (
                    <i className="bc-v2-status-dot" />
                  )}
                  {statusLabel}
                </span>
              )}
            </div>
          </footer>

          {/* INLINE CHAT COMPOSER */}

          <BharatConnectChatComposer
            key={`${userKey || ""}:${customerId}:${view}`}
            customerId={String(customerId)}
            customerName={name}
            view={view}
            category={category}
            userKey={userKey}
            writeEnabled={writeEnabled}
            onSent={() => {
              contextRef.current?.requestLatest?.("change");
              onRefreshCustomers?.();
            }}
            onAdvancedCompose={
              onCompose
                ? () => handleCompose({
                    mode: "compose",
                    customerId,
                  })
                : undefined
            }
          />
        </>
      )}
    </div>
  );
}

/* =========================================================
   AUTHORIZED ENTRY COMPONENT
========================================================= */

export default function BharatConnectTimeline({
  customer,
  user,
  view,
  onCompose,
  onBack,
  onRefreshCustomers,
  writeEnabled = false,
  liveSignal,
  liveStatus,
}) {
  const isAdmin =
    String(user?.role || "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_") === "super_admin";

  const effectiveView =
    isAdmin && view !== "my_mailbox"
      ? "all_customers"
      : "my_mailbox";

  const userKey =
    user?._id ??
    user?.id ??
    user?.email ??
    null;

  if (!customer?._id && !customer?.id) {
    return null;
  }

  return (
    <TimelineWorkspace
      key={`${userKey || ""}:${customer._id ?? customer.id}:${effectiveView}`}
      customer={customer}
      userKey={userKey}
      view={effectiveView}
      isAdmin={isAdmin}
      onCompose={onCompose}
      onBack={onBack}
      onRefreshCustomers={onRefreshCustomers}
      writeEnabled={writeEnabled}
      liveSignal={liveSignal}
      liveStatus={liveStatus}
    />
  );
}