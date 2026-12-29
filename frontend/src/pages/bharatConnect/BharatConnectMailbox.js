import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  Inbox,
  Send,
  Search,
  Mail,
  Reply,
  Forward,
  ArrowLeft,
  Paperclip,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Archive,
  GitMerge,
  FileText,
  Download,
  X,
  Plus,
} from "lucide-react";

import {
  getBharatConnectMailbox,
  getBharatConnectMessage,
  downloadBharatConnectAttachment,
  submitBharatConnectMessageForReview,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

const PAGE_SIZE = 30;
const REFRESH_INTERVAL = 45000;

const FOLDERS = [
  { value: "inbox", label: "Inbox", icon: Inbox },
  { value: "unread", label: "Unread", icon: Mail },
  { value: "sent", label: "Sent", icon: Send },
  { value: "all", label: "All mail", icon: Mail },
  { value: "archive", label: "Archived", icon: Archive },
];

function getResult(response) {
  if (response?.success === false) {
    throw new Error(response.message || "Operation failed.");
  }

  return response?.data ?? response;
}

function mailboxId(message) {
  return String(
    message?.mailboxId ??
    message?._id ??
    message?.id ??
    ""
  );
}

function formatAddress(person) {
  if (typeof person === "string") {
    return person;
  }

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

function formatDate(value, full = false) {
  if (!value) return "";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "";
  }

  if (
    !full &&
    date.toDateString() === new Date().toDateString()
  ) {
    return date.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return full
    ? date.toLocaleString("en-IN")
    : date.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
      });
}

function formatFileSize(value) {
  const size = Number(value);

  if (!Number.isFinite(size) || size < 0) {
    return "";
  }

  if (size < 1024) return `${size} B`;

  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function getInitials(value) {
  return String(value || "Email")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function getSender(message) {
  if (message.direction === "outgoing") {
    const recipient = message.to?.[0];

    return (
      recipient?.name ||
      formatAddress(recipient) ||
      "Sent email"
    );
  }

  return (
    message.from?.name ||
    formatAddress(message.from) ||
    message.senderEmail ||
    "Unknown sender"
  );
}

function normalizeRow(row) {
  return {
    ...(row.message || {}),
    ...row,

    mailboxId:
      row.mailboxId ??
      row._id ??
      row.id,

    date:
      row.internalDate ??
      row.date,
  };
}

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
    index % 2 ? (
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
   AUTHORIZED PERSONAL MAILBOX

   Even Super Admin uses their own mailbox here.
   Consolidated customer communication remains available
   separately inside the Customers workspace.
========================================================= */

function BharatConnectMailbox({ onCompose }) {
  const [folder, setFolder] = useState("inbox");

  const [search, setSearch] = useState("");
  const [messages, setMessages] = useState([]);

  const [selected, setSelected] = useState(null);
  const [selectedId, setSelectedId] = useState("");

  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);

  const [refresh, setRefresh] = useState(0);

  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [notice, setNotice] = useState("");

  const [reviewing, setReviewing] = useState(false);
  const [downloading, setDownloading] = useState("");

  const [cursors, setCursors] = useState([null]);

  const [nextCursor, setNextCursor] = useState(null);

  const [unclassifiedOnly, setUnclassifiedOnly] =
    useState(false);

  const page = cursors.length;
  const cursor = cursors[page - 1];

  const mountedRef = useRef(true);
  const detailRequestRef = useRef(null);

  const reviewLockRef = useRef(false);
  const downloadLockRef = useRef(false);

  const selectedIdRef = useRef("");

  /* =======================================================
     CANCEL REQUESTS ON UNMOUNT
  ======================================================= */

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      detailRequestRef.current?.abort();
    };
  }, []);

  /* =======================================================
     LOAD MAILBOX WITH SERVER-SIDE PAGINATION

     Automatically refresh the latest page only.
  ======================================================= */

  useEffect(() => {
    const controller = new AbortController();

    let active = true;
    let running = false;

    setLoading(true);
    setMessages([]);
    setNextCursor(null);
    setError("");

    const load = async (silent = false) => {
      if (
        !active ||
        running ||
        (silent && document.hidden)
      ) {
        return;
      }

      running = true;

      try {
        const result = getResult(
          await getBharatConnectMailbox(
            {
              view: "my_mailbox",
              folder,
              search: search.trim(),
              limit: PAGE_SIZE,

              ...(cursor ? { cursor } : {}),
            },

            {
              signal: controller.signal,
            }
          )
        );

        if (!active) return;

        const rows = Array.isArray(result)
          ? result
          : result?.items ?? result?.messages ?? [];

        setMessages(
          Array.isArray(rows)
            ? rows.map(normalizeRow)
            : []
        );

        setNextCursor(result?.nextCursor ?? null);

        setError("");
      } catch (err) {
        if (active && !controller.signal.aborted) {
          setError(getBharatConnectErrorMessage(err));
        }
      } finally {
        running = false;

        if (active) {
          setLoading(false);
        }
      }
    };

    const timer = setTimeout(
      () => load(false),
      280
    );

    const interval =
      !cursor && !search.trim()
        ? setInterval(
            () => load(true),
            REFRESH_INTERVAL
          )
        : null;

    return () => {
      active = false;
      controller.abort();

      clearTimeout(timer);

      if (interval) {
        clearInterval(interval);
      }
    };
  }, [folder, search, cursor, refresh]);

  /* =======================================================
     CLOSE EMAIL DETAILS
  ======================================================= */

  const closeMessage = () => {
    detailRequestRef.current?.abort();

    detailRequestRef.current = null;
    selectedIdRef.current = "";

    setSelected(null);
    setSelectedId("");

    setDetailLoading(false);
    setDetailError("");
    setNotice("");
  };

  /* =======================================================
     OPEN FULL EMAIL

     Ignore results belonging to previous selections.
  ======================================================= */

  const openMessage = async (message) => {
    const id = mailboxId(message);

    if (!id) return;

    detailRequestRef.current?.abort();

    const controller = new AbortController();

    detailRequestRef.current = controller;

    selectedIdRef.current = id;
    setSelectedId(id);

    setSelected(null);
    setDetailLoading(true);
    setDetailError("");
    setNotice("");

    try {
      const result = getResult(
        await getBharatConnectMessage(id, {
          view: "my_mailbox",
          signal: controller.signal,
        })
      );

      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        selectedIdRef.current !== id
      ) {
        return;
      }

      if (!result?.message) {
        throw new Error("Email details are unavailable.");
      }

      setSelected({
        ...message,
        ...result.message,

        mailboxId: result.mailbox?._id ?? id,

        accountId:
          result.mailbox?.accountId ??
          message.accountId,

        threadId:
          result.mailbox?.threadId ??
          message.threadId,

        direction:
          result.mailbox?.direction ??
          message.direction,

        internalDate:
          result.mailbox?.internalDate ??
          message.internalDate ??
          message.date,

        visibility: message.visibility,

        attachments: Array.isArray(result.attachments)
          ? result.attachments
          : [],
      });
    } catch (err) {
      if (
        mountedRef.current &&
        !controller.signal.aborted
      ) {
        setDetailError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      if (
        mountedRef.current &&
        detailRequestRef.current === controller
      ) {
        detailRequestRef.current = null;
        setDetailLoading(false);
      }
    }
  };

  /* =======================================================
     SUBMIT BUSINESS EMAIL FOR CUSTOMER REVIEW

     Do not automatically classify unknown emails.
     Submission can make the email accessible as
     business communication to authorized management.
  ======================================================= */

  const submitReview = async () => {
    if (
      !selected ||
      reviewLockRef.current ||
      selected.visibility === "excluded" ||
      selected.isDraft ||
      selected.isSpam ||
      selected.isTrash
    ) {
      return;
    }

    const id = mailboxId(selected);

    if (!id) return;

    if (
      !window.confirm(
        "Submit this email as business communication?\n\n" +
          "The email may become visible to authorized management. " +
          "Confirm that it contains relevant company communication."
      )
    ) {
      return;
    }

    reviewLockRef.current = true;

    setReviewing(true);
    setDetailError("");
    setNotice("");

    try {
      getResult(
        await submitBharatConnectMessageForReview(id)
      );

      if (!mountedRef.current) return;

      setMessages((current) =>
        current.map((message) =>
          mailboxId(message) === id
            ? { ...message, visibility: "business" }
            : message
        )
      );

      if (selectedIdRef.current === id) {
        setSelected((current) =>
          mailboxId(current) === id
            ? { ...current, visibility: "business" }
            : current
        );

        setNotice(
          "Submitted as business communication. Customer mapping may still require review."
        );
      }
    } catch (err) {
      if (
        mountedRef.current &&
        selectedIdRef.current === id
      ) {
        setDetailError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      reviewLockRef.current = false;

      if (mountedRef.current) {
        setReviewing(false);
      }
    }
  };

  /* =======================================================
     AUTHORIZED ATTACHMENT DOWNLOAD
  ======================================================= */

  const download = async (attachment) => {
    const id =
      attachment._id ??
      attachment.id ??
      attachment.attachmentId;

    if (
      !id ||
      downloadLockRef.current ||
      attachment.scanStatus === "blocked"
    ) {
      return;
    }

    const originalSelection = selectedIdRef.current;

    downloadLockRef.current = true;

    setDownloading(String(id));
    setDetailError("");

    try {
      await downloadBharatConnectAttachment(
        id,

        attachment.originalFileName ||
          attachment.filename ||
          "attachment",

        {
          view: "my_mailbox",
        }
      );
    } catch (err) {
      if (
        mountedRef.current &&
        selectedIdRef.current === originalSelection
      ) {
        setDetailError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      downloadLockRef.current = false;

      if (mountedRef.current) {
        setDownloading("");
      }
    }
  };

  /* =======================================================
     FILTER AND PAGE CONTROLS
  ======================================================= */

  const resetPages = () => {
    setCursors([null]);
    setNextCursor(null);
    setLoading(true);
  };

  const changeFolder = (value) => {
    if (value === folder) return;

    closeMessage();
    setFolder(value);
    resetPages();
  };

  const changeSearch = (value) => {
    closeMessage();
    setSearch(value);
    resetPages();
  };

  const refreshMailbox = () => {
    setRefresh((value) => value + 1);
  };

  const visibleMessages = unclassifiedOnly
    ? messages.filter(
        (message) =>
          message.visibility === "unclassified"
      )
    : messages;

  const unclassifiedCount = messages.filter(
    (message) =>
      message.visibility === "unclassified"
  ).length;

  const isOpen = Boolean(selectedId);

  const canRequestReview =
    selected?.visibility === "unclassified" &&
    !selected?.isDraft &&
    !selected?.isSpam &&
    !selected?.isTrash;

  const replyEligible =
    selected &&
    !selected.isDraft &&
    !selected.isSpam &&
    !selected.isTrash;

  return (
    <div className="bc-workspace bc-mailbox-v3">

      {/* HEADER */}

      <header className="bc-mb-header">
        <div>
          <h2>Mailbox</h2>

          <p>
            Review emails outside your customer conversations.
          </p>
        </div>

        <div className="bc-mb-header-actions">
          <button
            type="button"
            className="bc-mb-icon"
            aria-label="Refresh mailbox"
            title="Refresh mailbox"
            disabled={loading}
            onClick={refreshMailbox}
          >
            <RefreshCw
              size={18}
              className={loading ? "bc-v2-spin" : ""}
            />
          </button>

          {onCompose && (
            <button
              type="button"
              className="bc-button bc-button-primary"
              onClick={() =>
                onCompose({ mode: "compose" })
              }
            >
              <Plus size={17} />
              Compose
            </button>
          )}
        </div>
      </header>

      {/* MAILBOX WORKSPACE */}

      <div
        className={[
          "bc-mb-layout",
          isOpen ? "bc-mb-open" : "",
        ].join(" ")}
      >
        {/* EMAIL DIRECTORY */}

        <aside className="bc-mb-directory">

          <div className="bc-mb-directory-tools">
            <div className="bc-mb-search">
              <Search size={17} />

              <input
                type="search"
                value={search}
                maxLength={200}
                placeholder="Search emails..."
                aria-label="Search email subjects, senders and content"
                onChange={(event) =>
                  changeSearch(event.target.value)
                }
              />

              {search && (
                <button
                  type="button"
                  className="bc-mb-clear"
                  aria-label="Clear search"
                  onClick={() => changeSearch("")}
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <nav
              className="bc-mb-folders"
              aria-label="Mailbox folders"
            >
              {FOLDERS.map((item) => {
                const Icon = item.icon;

                return (
                  <button
                    type="button"
                    key={item.value}
                    className={
                      folder === item.value
                        ? "active"
                        : ""
                    }
                    aria-pressed={folder === item.value}
                    onClick={() =>
                      changeFolder(item.value)
                    }
                  >
                    <Icon size={14} />
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <label className="bc-mb-classification-filter">
              <input
                type="checkbox"
                checked={unclassifiedOnly}
                onChange={(event) =>
                  setUnclassifiedOnly(
                    event.target.checked
                  )
                }
              />

              <span>
                Unclassified on this page
              </span>

              <strong>{unclassifiedCount}</strong>
            </label>
          </div>

          {error && (
            <div className="bc-mb-error" role="alert">
              {error}

              <button
                type="button"
                className="bc-text-button"
                onClick={refreshMailbox}
              >
                Retry
              </button>
            </div>
          )}

          {/* EMAIL LIST */}

          <div className="bc-mb-list">
            {loading && (
              <div
                className="bc-mb-loading"
                role="status"
              >
                <RefreshCw
                  size={18}
                  className="bc-v2-spin"
                />
                Loading emails...
              </div>
            )}

            {!loading &&
              !visibleMessages.length &&
              !error && (
                <div className="bc-mb-empty">
                  <Inbox size={32} />

                  <h3>
                    {unclassifiedOnly
                      ? "No unclassified emails on this page"
                      : "No emails found"}
                  </h3>

                  <p>
                    {unclassifiedOnly && nextCursor
                      ? "Check the next page for more emails."
                      : "Try another folder or search."}
                  </p>
                </div>
              )}

            {!loading &&
              visibleMessages.map((message) => {
                const id = mailboxId(message);

                const sender = getSender(message);

                const business =
                  message.visibility === "business";

                const unclassified =
                  message.visibility === "unclassified";

                return (
                  <button
                    type="button"
                    key={id}
                    className={[
                      "bc-mb-row",
                      selectedId === id ? "is-selected" : "",
                      message.isUnread ? "is-unread" : "",
                    ].join(" ")}
                    aria-pressed={selectedId === id}
                    onClick={() => openMessage(message)}
                  >
                    <span className="bc-mb-avatar">
                      {getInitials(sender)}
                    </span>

                    <span className="bc-mb-row-content">
                      <span className="bc-mb-row-top">
                        <strong title={sender}>
                          <Highlight
                            text={sender}
                            search={search}
                          />
                        </strong>

                        <time>
                          {formatDate(message.date)}
                        </time>
                      </span>

                      <span className="bc-mb-subject">
                        <Highlight
                          text={
                            message.subject ||
                            "(No subject)"
                          }
                          search={search}
                        />
                      </span>

                      <span className="bc-mb-snippet">
                        <Highlight
                          text={message.snippet}
                          search={search}
                        />
                      </span>

                      <span className="bc-mb-row-tags">
                        {business && (
                          <span className="bc-mb-tag business">
                            Business
                          </span>
                        )}

                        {unclassified && (
                          <span className="bc-mb-tag unclassified">
                            Unclassified
                          </span>
                        )}

                        {message.messageType &&
                          message.messageType !== "human" && (
                            <span className="bc-mb-tag automated">
                              {message.messageType.replace(
                                /_/g,
                                " "
                              )}
                            </span>
                          )}

                        {message.hasAttachments && (
                          <Paperclip size={12} />
                        )}

                        {message.isUnread && (
                          <i
                            className="bc-mb-unread-dot"
                            aria-label="Unread email"
                          />
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
          </div>

          {/* PAGINATION */}

          <footer className="bc-mb-pagination">
            <span>
              {visibleMessages.length} emails
              {unclassifiedOnly ? " shown" : ""}
            </span>

            <div>
              <button
                type="button"
                className="bc-mb-icon"
                aria-label="Previous page"
                disabled={page === 1 || loading}
                onClick={() => {
                  closeMessage();
                  setLoading(true);
                  setNextCursor(null);

                  setCursors((current) =>
                    current.slice(0, -1)
                  );
                }}
              >
                <ChevronLeft size={17} />
              </button>

              <span>Page {page}</span>

              <button
                type="button"
                className="bc-mb-icon"
                aria-label="Next page"
                disabled={!nextCursor || loading}
                onClick={() => {
                  closeMessage();

                  const following = nextCursor;

                  setLoading(true);
                  setNextCursor(null);

                  setCursors((current) => [
                    ...current,
                    following,
                  ]);
                }}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </footer>
        </aside>

        {/* EMAIL READING PANEL */}

        <section className="bc-mb-reader">
          {isOpen && (
            <div className="bc-mb-reader-toolbar">
              <button
                type="button"
                className="bc-text-button"
                onClick={closeMessage}
              >
                <ArrowLeft size={17} />
                Back to mailbox
              </button>
            </div>
          )}

          {detailLoading && (
            <div
              className="bc-mb-loading"
              role="status"
            >
              <RefreshCw
                size={21}
                className="bc-v2-spin"
              />
              Loading original email...
            </div>
          )}

          {detailError && (
            <div className="bc-mb-error" role="alert">
              {detailError}

              {!selected && (
                <button
                  type="button"
                  className="bc-text-button"
                  onClick={() => {
                    const message = messages.find(
                      (item) =>
                        mailboxId(item) === selectedId
                    );

                    if (message) {
                      openMessage(message);
                    } else {
                      closeMessage();
                    }
                  }}
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {notice && (
            <div className="bc-mb-success" role="status">
              {notice}
            </div>
          )}

          {!isOpen && (
            <div className="bc-mb-welcome">
              <span>
                <Mail size={36} strokeWidth={1.5} />
              </span>

              <h3>Select an email</h3>

              <p>
                Open an email to read its original content,
                download attachments or submit relevant
                communication for customer review.
              </p>
            </div>
          )}

          {selected && !detailLoading && (
            <>
              <article className="bc-mb-email">

                <div className="bc-mb-email-heading">
                  <h2>
                    <Highlight
                      text={
                        selected.subject ||
                        "(No subject)"
                      }
                      search={search}
                    />
                  </h2>

                  {selected.visibility === "business" && (
                    <span className="bc-mb-tag business">
                      Business communication
                    </span>
                  )}

                  {selected.visibility === "unclassified" && (
                    <span className="bc-mb-tag unclassified">
                      Awaiting classification
                    </span>
                  )}
                </div>

                {/* ORIGINAL HEADER DETAILS */}

                <div className="bc-mb-addresses">
                  <div>
                    <label>From</label>

                    <span>
                      {formatAddress(selected.from) ||
                        selected.senderEmail ||
                        "Unknown"}
                    </span>
                  </div>

                  {formatRecipients(selected.to) && (
                    <div>
                      <label>To</label>
                      <span>
                        {formatRecipients(selected.to)}
                      </span>
                    </div>
                  )}

                  {formatRecipients(selected.cc) && (
                    <div>
                      <label>CC</label>

                      <span>
                        {formatRecipients(selected.cc)}
                      </span>
                    </div>
                  )}

                  <div>
                    <label>Date</label>

                    <span>
                      {formatDate(
                        selected.internalDate,
                        true
                      )}
                    </span>
                  </div>
                </div>

                {/* SAFE EMAIL BODY */}

                <div className="bc-mb-body">
                  <Highlight
                    text={
                      selected.bodyText ||
                      selected.textBody ||
                      selected.snippet ||
                      "No plain-text content available."
                    }
                    search={search}
                  />
                </div>

                {selected.parseStatus &&
                  selected.parseStatus !== "parsed" && (
                    <p className="bc-muted">
                      This email was partially imported.
                    </p>
                  )}

                {/* ATTACHMENTS */}

                {selected.attachments?.length > 0 && (
                  <section className="bc-mb-attachments">
                    <h4>
                      <Paperclip size={16} />

                      Attachments (
                      {selected.attachments.length})
                    </h4>

                    <div className="bc-mb-attachment-grid">
                      {selected.attachments.map(
                        (attachment, index) => {
                          const id = String(
                            attachment._id ??
                            attachment.id ??
                            attachment.attachmentId ??
                            ""
                          );

                          const filename =
                            attachment.originalFileName ||
                            attachment.filename ||
                            "Attachment";

                          const blocked =
                            attachment.scanStatus ===
                            "blocked";

                          return (
                            <button
                              type="button"
                              key={id || index}
                              className="bc-mb-file"
                              onClick={() =>
                                download(attachment)
                              }
                              disabled={
                                !id ||
                                blocked ||
                                Boolean(downloading)
                              }
                              title={filename}
                            >
                              <span className="bc-mb-file-icon">
                                <FileText size={21} />
                              </span>

                              <span className="bc-mb-file-info">
                                <strong>{filename}</strong>

                                <small>
                                  {blocked
                                    ? "Blocked"
                                    : downloading === id
                                    ? "Downloading..."
                                    : formatFileSize(
                                        attachment.sizeBytes
                                      ) || "Download file"}
                                </small>
                              </span>

                              <Download size={17} />
                            </button>
                          );
                        }
                      )}
                    </div>
                  </section>
                )}

                {selected.hasAttachments &&
                  !selected.attachments?.length && (
                    <p className="bc-muted">
                      Attachment metadata is unavailable.
                    </p>
                  )}

                {/* BUSINESS CLASSIFICATION */}

                {canRequestReview && (
                  <div className="bc-mb-review-panel">
                    <GitMerge size={20} />

                    <div>
                      <strong>Relevant customer email?</strong>

                      <p>
                        Submit business communication for
                        customer mapping review.
                      </p>
                    </div>

                    <button
                      type="button"
                      className="bc-button bc-button-secondary"
                      disabled={reviewing}
                      onClick={submitReview}
                    >
                      {reviewing
                        ? "Submitting..."
                        : "Submit for review"}
                    </button>
                  </div>
                )}
              </article>

              {/* REPLY AND FORWARD */}

              <footer className="bc-mb-reader-footer">
                <span>
                  {selected.isUnread
                    ? "Unread in Gmail at last sync"
                    : "Synchronized email"}
                </span>

                {onCompose && replyEligible && (
                  <div>
                    <button
                      type="button"
                      className="bc-button bc-button-secondary"
                      onClick={() =>
                        onCompose({
                          mode: "forward",
                          message: selected,
                        })
                      }
                    >
                      <Forward size={16} />
                      Forward
                    </button>

                    <button
                      type="button"
                      className="bc-button bc-button-primary"
                      onClick={() =>
                        onCompose({
                          mode: "reply",
                          message: selected,
                        })
                      }
                    >
                      <Reply size={16} />
                      Reply
                    </button>
                  </div>
                )}
              </footer>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

export default BharatConnectMailbox;