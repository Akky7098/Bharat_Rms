import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  CalendarClock,
  Plus,
  CheckCircle2,
  RefreshCw,
  Clock,
  Search,
  Mail,
  Reply,
  X,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Paperclip,
  Download,
} from "lucide-react";

import {
  getBharatConnectFollowUps,
  getBharatConnectMailbox,
  getBharatConnectMessage,
  downloadBharatConnectAttachment,
  createBharatConnectFollowUp,
  completeBharatConnectFollowUp,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

const PAGE_SIZE = 25;

const RESOLUTIONS = [
  ["manual", "Completed manually"],
  ["phone_call", "Resolved by phone call"],
  ["customer_visit", "Resolved during customer visit"],
  ["resolved_by_team", "Resolved by team member"],
  ["no_reply_required", "No reply required"],
];

function getResult(response) {
  if (response?.success === false) {
    throw new Error(
      response.message || "Operation failed."
    );
  }

  return response?.data ?? response;
}

function formatDate(value) {
  if (!value) return "Not available";

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Not available";
}

function address(person) {
  if (typeof person === "string") return person;

  return person?.name || person?.email || "";
}

function dueStatus(value) {
  if (!value) {
    return {
      label: "No due date",
      tone: "normal",
    };
  }

  const due = new Date(value);

  if (!Number.isFinite(due.getTime())) {
    return {
      label: "Invalid date",
      tone: "normal",
    };
  }

  if (due.getTime() <= Date.now()) {
    return {
      label: "Overdue",
      tone: "overdue",
    };
  }

  if (
    due.toDateString() === new Date().toDateString()
  ) {
    return {
      label: "Due today",
      tone: "today",
    };
  }

  return {
    label: "Upcoming",
    tone: "normal",
  };
}

/* =========================================================
   EMAIL PICKER FOR MANUAL FOLLOW-UPS

   Backend derives customer identity from the selected email.
   Do not create a reminder against an arbitrary customer ID.
========================================================= */

function FollowUpForm({
  onClose,
  onSaved,
  writeEnabled,
}) {
  const [search, setSearch] = useState("");
  const [emails, setEmails] = useState([]);

  const [selected, setSelected] = useState(null);

  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [previousPages, setPreviousPages] = useState([]);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [priority, setPriority] = useState("normal");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");

  const [reload, setReload] = useState(0);

  const lockRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    setEmails([]);
    setNextCursor(null);
    setListError("");

    const timer = setTimeout(async () => {
      try {
        const result = getResult(
          await getBharatConnectMailbox(
            {
              view: "my_mailbox",
              folder: "all",
              search: search.trim(),
              limit: 15,
              ...(cursor ? { cursor } : {}),
            },
            {
              signal: controller.signal,
            }
          )
        );

        if (!controller.signal.aborted) {
          setEmails(
            Array.isArray(result)
              ? result
              : result?.items ?? result?.messages ?? []
          );

          setNextCursor(result?.nextCursor ?? null);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setListError(
            getBharatConnectErrorMessage(err)
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, cursor, reload]);

  const save = async (event) => {
    event.preventDefault();

    if (
      !writeEnabled ||
      lockRef.current
    ) {
      return;
    }

    const mailboxId =
      selected?.mailboxId ??
      selected?._id;

    const due = new Date(dueAt);

    if (!mailboxId) {
      setError("Select an email for this follow-up.");
      return;
    }

    if (!title.trim() || title.length > 500) {
      setError("Enter a valid follow-up title.");
      return;
    }

    if (!Number.isFinite(due.getTime())) {
      setError("Select a valid due date and time.");
      return;
    }

    if (due.getTime() <= Date.now()) {
      setError("Select a future due date.");
      return;
    }

    lockRef.current = true;

    setSaving(true);
    setError("");

    try {
      getResult(
        await createBharatConnectFollowUp({
          mailboxId,

          title: title.trim(),

          description: description.trim(),

          dueAt: due.toISOString(),

          priority,
        })
      );

      if (mountedRef.current) {
        onSaved?.();
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(
          `${getBharatConnectErrorMessage(err)} ` +
          "Check whether the follow-up already exists before retrying."
        );
      }
    } finally {
      lockRef.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  return (
    <section className="bc-v3-panel bc-fu-form">
      <div className="bc-v3-panel-heading">
        <div>
          <h3>Create follow-up</h3>

          <p>Link a reminder to an authorized email.</p>
        </div>

        <button
          type="button"
          className="bc-v3-icon-btn"
          aria-label="Close follow-up form"
          disabled={saving}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>

      {error && (
        <div className="bc-error" role="alert">
          {error}
        </div>
      )}

      <form onSubmit={save}>
        <label className="bc-fu-label">
          Related email
        </label>

        {selected ? (
          <div className="bc-fu-selected-email">
            <Mail size={22} />

            <div>
              <strong>
                {selected.message?.subject ||
                  selected.subject ||
                  "(No subject)"}
              </strong>

              <small>
                {formatDate(selected.internalDate)}
              </small>
            </div>

            <button
              type="button"
              className="bc-v3-link-btn"
              disabled={saving}
              onClick={() => setSelected(null)}
            >
              Change
            </button>
          </div>
        ) : (
          <>
            <div className="bc-mb-search">
              <Search size={17} />

              <input
                value={search}
                maxLength={200}
                placeholder="Search your emails..."
                aria-label="Find related email"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setCursor(null);
                  setNextCursor(null);
                  setPreviousPages([]);
                }}
              />
            </div>

            <div className="bc-fu-email-picker">
              {listError && (
                <div className="bc-error" role="alert">
                  {listError}

                  <button
                    type="button"
                    className="bc-v3-link-btn"
                    onClick={() =>
                      setReload((value) => value + 1)
                    }
                  >
                    Retry
                  </button>
                </div>
              )}

              {loading && (
                <p className="bc-muted">
                  Loading emails...
                </p>
              )}

              {!loading &&
                !listError &&
                !emails.length && (
                  <p className="bc-muted">
                    No matching emails found.
                  </p>
                )}

              {!loading &&
                emails.map((email) => {
                  const message =
                    email.message || email;

                  return (
                    <button
                      type="button"
                      className="bc-fu-picker-row"
                      key={email.mailboxId ?? email._id}
                      onClick={() => {
                        setSelected(email);

                        if (!title.trim()) {
                          setTitle(
                            `Follow up: ${
                              message.subject ||
                              "Customer email"
                            }`.slice(0, 500)
                          );
                        }

                        setError("");
                      }}
                    >
                      <Mail size={17} />

                      <div>
                        <strong>
                          {message.subject ||
                            "(No subject)"}
                        </strong>

                        <small>
                          {address(message.from)}
                        </small>
                      </div>

                      <span>
                        {formatDate(email.internalDate)}
                      </span>
                    </button>
                  );
                })}
            </div>

            <div className="bc-fu-pagination">
              <button
                type="button"
                className="bc-v3-icon-btn"
                aria-label="Previous email page"
                disabled={
                  loading ||
                  !previousPages.length
                }
                onClick={() => {
                  setCursor(
                    previousPages[previousPages.length - 1]
                  );

                  setPreviousPages(
                    (pages) => pages.slice(0, -1)
                  );
                }}
              >
                <ChevronLeft size={16} />
              </button>

              <span>Page {previousPages.length + 1}</span>

              <button
                type="button"
                className="bc-v3-icon-btn"
                aria-label="Next email page"
                disabled={loading || !nextCursor}
                onClick={() => {
                  setPreviousPages(
                    (pages) => [...pages, cursor]
                  );

                  setCursor(nextCursor);
                }}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </>
        )}

        <label className="bc-fu-form-field">
          Follow-up title

          <input
            value={title}
            maxLength={500}
            required
            disabled={saving}
            placeholder="Example: Confirm revised quotation"
            onChange={(event) =>
              setTitle(event.target.value)
            }
          />
        </label>

        <div className="bc-fu-field-grid">
          <label className="bc-fu-form-field">
            Due date and time

            <input
              type="datetime-local"
              required
              disabled={saving}
              value={dueAt}
              onChange={(event) =>
                setDueAt(event.target.value)
              }
            />
          </label>

          <label className="bc-fu-form-field">
            Priority

            <select
              value={priority}
              disabled={saving}
              onChange={(event) =>
                setPriority(event.target.value)
              }
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </label>
        </div>

        <label className="bc-fu-form-field">
          Notes

          <textarea
            rows={3}
            value={description}
            maxLength={5000}
            disabled={saving}
            placeholder="What needs to be discussed or completed?"
            onChange={(event) =>
              setDescription(event.target.value)
            }
          />
        </label>

        <div className="bc-toolbar">
          <button
            type="submit"
            className="bc-button bc-button-primary"
            disabled={
              !writeEnabled ||
              saving ||
              !selected
            }
          >
            <CheckCircle2 size={16} />

            {saving
              ? "Saving..."
              : "Create follow-up"}
          </button>

          <button
            type="button"
            className="bc-button bc-button-secondary"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}

/* =========================================================
   ORIGINAL FOLLOW-UP EMAIL
========================================================= */

function FollowUpEmail({
  mailboxId,
  view,
  onCompose,
}) {
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState("");

  const mountedRef = useRef(true);
  const downloadLock = useRef(false);

  useEffect(() => {
    mountedRef.current = true;

    const controller = new AbortController();

    setLoading(true);
    setError("");
    setDetails(null);

    const load = async () => {
      try {
        const result = getResult(
          await getBharatConnectMessage(
            mailboxId,
            {
              view,
              signal: controller.signal,
            }
          )
        );

        if (!controller.signal.aborted) {
          setDetails(result);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(
            getBharatConnectErrorMessage(err)
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    load();

    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [mailboxId, view]);

  const download = async (attachment) => {
    const id = attachment._id ?? attachment.id;

    if (
      !id ||
      downloadLock.current ||
      attachment.scanStatus === "blocked"
    ) {
      return;
    }

    downloadLock.current = true;
    setDownloading(String(id));
    setError("");

    try {
      await downloadBharatConnectAttachment(
        id,
        attachment.originalFileName ||
          attachment.filename ||
          "attachment",
        { view }
      );
    } catch (err) {
      if (mountedRef.current) {
        setError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      downloadLock.current = false;

      if (mountedRef.current) {
        setDownloading("");
      }
    }
  };

  const message = details?.message;

  return (
    <div className="bc-fu-original">
      {error && (
        <div className="bc-error" role="alert">
          {error}
        </div>
      )}

      {loading && (
        <p className="bc-muted">
          Loading original email...
        </p>
      )}

      {message && (
        <>
          <strong>
            {message.subject || "(No subject)"}
          </strong>

          <p className="bc-muted">
            From: {address(message.from)}
          </p>

          <div className="bc-fu-original-body">
            {message.bodyText ||
              message.snippet ||
              "No plain-text content available."}
          </div>

          {details.attachments?.map((attachment) => (
            <button
              type="button"
              key={attachment._id ?? attachment.id}
              className="bc-fu-attachment"
              disabled={
                Boolean(downloading) ||
                attachment.scanStatus === "blocked"
              }
              onClick={() => download(attachment)}
            >
              <Paperclip size={15} />

              {attachment.originalFileName ||
                attachment.filename ||
                "Attachment"}

              <Download size={14} />
            </button>
          ))}

          {onCompose && view === "my_mailbox" && (
            <button
              type="button"
              className="bc-button bc-button-secondary"
              onClick={() =>
                onCompose({
                  mode: "reply",

                  message: {
                    ...message,
                    mailboxId,
                    accountId: details.mailbox?.accountId,
                    threadId: details.mailbox?.threadId,
                    direction: details.mailbox?.direction,
                  },
                })
              }
            >
              <Reply size={15} />
              Reply to email
            </button>
          )}
        </>
      )}
    </div>
  );
}

/* =========================================================
   FOLLOW-UP RESOLUTION FORM
========================================================= */

function ResolveFollowUp({
  item,
  busy,
  onCancel,
  onComplete,
}) {
  const [type, setType] = useState("manual");
  const [note, setNote] = useState("");

  return (
    <form
      className="bc-fu-resolution"
      onSubmit={(event) => {
        event.preventDefault();

        onComplete(item, {
          resolutionType: type,
          resolutionNote: note.trim(),
        });
      }}
    >
      <strong>Resolve follow-up</strong>

      <select
        className="bc-v3-select"
        value={type}
        disabled={busy}
        aria-label="Resolution type"
        onChange={(event) =>
          setType(event.target.value)
        }
      >
        {RESOLUTIONS.map(([value, label]) => (
          <option value={value} key={value}>
            {label}
          </option>
        ))}
      </select>

      <textarea
        rows={2}
        value={note}
        maxLength={2000}
        disabled={busy}
        aria-label="Resolution note"
        placeholder="Optional resolution note..."
        onChange={(event) =>
          setNote(event.target.value)
        }
      />

      <div className="bc-toolbar">
        <button
          type="submit"
          className="bc-button bc-button-primary"
          disabled={busy}
        >
          <CheckCircle2 size={16} />
          {busy ? "Resolving..." : "Confirm resolution"}
        </button>

        <button
          type="button"
          className="bc-button bc-button-secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/* =========================================================
   MAIN FOLLOW-UP WORKSPACE
========================================================= */

function BharatConnectFollowUps({
  user,
  writeEnabled = false,
  onCompose,
}) {
  const isAdmin =
    String(user?.role || "")
      .trim()
      .toLowerCase() === "super_admin";

  const [scope, setScope] = useState("my_mailbox");
  const [overdueOnly, setOverdueOnly] = useState(false);

  const view =
    isAdmin && scope === "all_customers"
      ? "all_customers"
      : "my_mailbox";

  const [items, setItems] = useState([]);

  const [showForm, setShowForm] = useState(false);

  const [expandedId, setExpandedId] = useState("");
  const [resolvingId, setResolvingId] = useState("");

  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [previousPages, setPreviousPages] = useState([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [refresh, setRefresh] = useState(0);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    let active = true;
    let running = false;

    setLoading(true);
    setItems([]);
    setNextCursor(null);
    setExpandedId("");
    setResolvingId("");
    setError("");

    const load = async (silent = false) => {
      if (
        !active ||
        running ||
        (silent && (
          document.hidden ||
          busyRef.current
        ))
      ) {
        return;
      }

      running = true;

      try {
        const result = getResult(
          await getBharatConnectFollowUps(
            {
              view,
              overdueOnly,
              limit: PAGE_SIZE,
              ...(cursor ? { cursor } : {}),
            },
            {
              signal: controller.signal,
            }
          )
        );

        if (active) {
          setItems(
            Array.isArray(result)
              ? result
              : result?.items ?? result?.followUps ?? []
          );

          setNextCursor(
            result?.nextCursor ?? null
          );

          setError("");
        }
      } catch (err) {
        if (
          active &&
          !controller.signal.aborted
        ) {
          setError(
            getBharatConnectErrorMessage(err)
          );
        }
      } finally {
        running = false;

        if (active) {
          setLoading(false);
        }
      }
    };

    load();

    const interval =
      !cursor && !showForm
        ? setInterval(
            () => load(true),
            60000
          )
        : null;

    return () => {
      active = false;
      controller.abort();

      if (interval) {
        clearInterval(interval);
      }
    };
  }, [
    view,
    overdueOnly,
    cursor,
    refresh,
    showForm,
  ]);

  const resetPages = () => {
    setCursor(null);
    setNextCursor(null);
    setPreviousPages([]);
    setExpandedId("");
    setResolvingId("");
    setRefresh((value) => value + 1);
  };

  const complete = async (item, resolution) => {
    if (
      !writeEnabled ||
      busyRef.current
    ) {
      return;
    }

    const id = item._id ?? item.id;

    if (!id) return;

    busyRef.current = true;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      getResult(
        await completeBharatConnectFollowUp(
          id,
          {
            view,
            ...resolution,
          }
        )
      );

      if (mountedRef.current) {
        setNotice(
          "Follow-up resolved successfully."
        );

        resetPages();
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <div className="bc-workspace bc-followups-v3">

      {/* HEADER */}

      <header className="bc-v3-section-header">
        <div>
          <h2>Customer follow-ups</h2>

          <p>
            Reply requirements, customer reminders and pending
            sales activities.
          </p>
        </div>

        <div className="bc-v3-header-actions">
          <button
            type="button"
            className="bc-v3-icon-btn"
            title="Refresh follow-ups"
            aria-label="Refresh follow-ups"
            disabled={loading || busy}
            onClick={resetPages}
          >
            <RefreshCw
              size={18}
              className={loading ? "bc-v2-spin" : ""}
            />
          </button>

          <button
            type="button"
            className="bc-button bc-button-primary"
            disabled={!writeEnabled || busy || showForm}
            onClick={() => setShowForm(true)}
          >
            <Plus size={17} />
            New follow-up
          </button>
        </div>
      </header>

      {!writeEnabled && (
        <div className="bc-warning">
          Follow-up viewing is available. Creating and resolving
          reminders are currently disabled.
        </div>
      )}

      {error && (
        <div className="bc-error" role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div className="bc-success" role="status">
          {notice}
        </div>
      )}

      {/* MANUAL FOLLOW-UP FORM */}

      {showForm && (
        <FollowUpForm
          writeEnabled={writeEnabled}
          onClose={() => setShowForm(false)}
          onSaved={() => {
            setShowForm(false);

            setNotice(
              "Follow-up created successfully."
            );

            resetPages();
          }}
        />
      )}

      {/* ACTIVE FOLLOW-UPS */}

      <section className="bc-v3-panel bc-fu-list-panel">

        <div className="bc-fu-toolbar">
          <div className="bc-fu-tabs">
            <button
              type="button"
              className={!overdueOnly ? "active" : ""}
              disabled={busy}
              onClick={() => {
                setOverdueOnly(false);
                resetPages();
              }}
            >
              <CalendarClock size={15} />
              All active
            </button>

            <button
              type="button"
              className={overdueOnly ? "active" : ""}
              disabled={busy}
              onClick={() => {
                setOverdueOnly(true);
                resetPages();
              }}
            >
              <Clock size={15} />
              Overdue
            </button>
          </div>

          {isAdmin && (
            <select
              className="bc-v3-select"
              value={view}
              disabled={busy}
              aria-label="Follow-up visibility"
              onChange={(event) => {
                setScope(event.target.value);
                resetPages();
              }}
            >
              <option value="my_mailbox">
                My follow-ups
              </option>

              <option value="all_customers">
                All customers
              </option>
            </select>
          )}
        </div>

        {loading && (
          <p className="bc-v3-loading">
            <RefreshCw
              size={17}
              className="bc-v2-spin"
            />
            Loading follow-ups...
          </p>
        )}

        {!loading &&
          !items.length &&
          !error && (
            <div className="bc-v3-empty">
              <CheckCircle2 size={35} />

              <h3>
                {overdueOnly
                  ? "No overdue follow-ups"
                  : "No active follow-ups"}
              </h3>

              <p>
                New reply requirements and reminders will
                appear here.
              </p>
            </div>
          )}

        {!loading &&
          items.map((item) => {
            const id = String(item._id ?? item.id);

            const status = dueStatus(item.dueAt);

            const automatic =
              item.followUpType === "pending_reply" ||
              item.source === "automatic";

            const customerName =
              item.customerName ||
              item.customer?.companyName ||
              item.customer?.name;

            return (
              <article
                className={[
                  "bc-fu-task",
                  `bc-fu-${status.tone}`,
                ].join(" ")}
                key={id}
              >
                <div className="bc-fu-task-main">
                  <span
                    className={`bc-fu-task-icon ${status.tone}`}
                  >
                    {automatic ? (
                      <Reply size={20} />
                    ) : (
                      <CalendarClock size={20} />
                    )}
                  </span>

                  <div className="bc-fu-task-info">
                    <div className="bc-fu-task-labels">
                      <span className="bc-fu-type">
                        {automatic
                          ? "Pending reply"
                          : "Manual reminder"}
                      </span>

                      <span
                        className={`bc-fu-status ${status.tone}`}
                      >
                        {status.label}
                      </span>

                      {["high", "urgent"].includes(
                        item.priority
                      ) && (
                        <span className="bc-fu-priority">
                          {item.priority} priority
                        </span>
                      )}
                    </div>

                    <h3>
                      {item.title || "Customer follow-up"}
                    </h3>

                    {customerName && (
                      <p className="bc-fu-customer-name">
                        {customerName}
                      </p>
                    )}

                    {(item.description || item.notes) && (
                      <p className="bc-fu-description">
                        {item.description || item.notes}
                      </p>
                    )}

                    <span className="bc-fu-due-date">
                      <Clock size={13} />
                      Due {formatDate(item.dueAt)}
                    </span>
                  </div>

                  <div className="bc-fu-task-actions">
                    {item.triggerMailboxId && (
                      <button
                        type="button"
                        className="bc-button bc-button-secondary"
                        onClick={() =>
                          setExpandedId(
                            expandedId === id
                              ? ""
                              : id
                          )
                        }
                      >
                        <Mail size={15} />

                        {expandedId === id
                          ? "Hide email"
                          : "View email"}
                      </button>
                    )}

                    <button
                      type="button"
                      className="bc-button bc-button-secondary"
                      disabled={!writeEnabled || busy}
                      onClick={() =>
                        setResolvingId(
                          resolvingId === id
                            ? ""
                            : id
                        )
                      }
                    >
                      <CheckCircle2 size={15} />
                      Resolve
                    </button>
                  </div>
                </div>

                {expandedId === id &&
                  item.triggerMailboxId && (
                    <FollowUpEmail
                      key={`${view}:${item.triggerMailboxId}`}
                      mailboxId={item.triggerMailboxId}
                      view={view}
                      onCompose={onCompose}
                    />
                  )}

                {resolvingId === id && (
                  <ResolveFollowUp
                    key={id}
                    item={item}
                    busy={busy}
                    onComplete={complete}
                    onCancel={() => setResolvingId("")}
                  />
                )}
              </article>
            );
          })}

        <footer className="bc-fu-pagination">
          <span>
            {items.length} active tasks on this page
          </span>

          <button
            type="button"
            className="bc-v3-icon-btn"
            aria-label="Previous follow-up page"
            disabled={
              loading ||
              busy ||
              !previousPages.length
            }
            onClick={() => {
              setCursor(
                previousPages[previousPages.length - 1]
              );

              setPreviousPages(
                (pages) => pages.slice(0, -1)
              );
            }}
          >
            <ChevronLeft size={17} />
          </button>

          <span>Page {previousPages.length + 1}</span>

          <button
            type="button"
            className="bc-v3-icon-btn"
            aria-label="Next follow-up page"
            disabled={loading || busy || !nextCursor}
            onClick={() => {
              setPreviousPages(
                (pages) => [...pages, cursor]
              );

              setCursor(nextCursor);
            }}
          >
            <ChevronRight size={17} />
          </button>
        </footer>
      </section>
    </div>
  );
}

export default BharatConnectFollowUps;