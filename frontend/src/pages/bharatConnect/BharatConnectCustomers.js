import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  Search, X, Building2, RefreshCw,
  ChevronLeft, ChevronRight, Database,
  Pause, Play, Eye, MessageSquare,
  Paperclip, Users,
} from "lucide-react";

import {
  getBharatConnectCustomers,
  getBharatConnectActiveConversations,
  importBharatConnectCustomers,
  getBharatConnectErrorMessage,
  subscribeBharatConnectLive,
  isLocalBharatConnect,
} from "../../services/bharatConnectService";

import BharatConnectTimeline from "./BharatConnectTimeline";

const PAGE_SIZE = 100;
const REFRESH_INTERVAL = 45000;
const LIVE_REFRESH_DELAY = 700;
const IMPORT_BATCH_SIZE = 10;
const IMPORT_DELAY_MS = 2000;

const IMPORT_SOURCES = [
  { value: "sales_order", label: "Sales Orders" },
  { value: "enquiry", label: "Enquiries" },
  { value: "cold_call", label: "Cold Calls" },
];

const EMPTY_PROGRESS = {
  sourceIndex: 0,
  cursor: null,
  processed: 0,
  created: 0,
  linked: 0,
  skipped: 0,
  review: 0,
  reviewItems: [],
  completed: false,
};

const delay = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

function getResult(response) {
  if (response?.success === false) {
    throw new Error(response.message || "Operation failed.");
  }

  return response?.data ?? response;
}

function getId(customer) {
  return String(customer?._id ?? customer?.id ?? "");
}

function customerName(customer) {
  return (
    customer?.companyName ||
    customer?.customerName ||
    customer?.name ||
    "Unknown customer"
  );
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

function avatarColor(name) {
  let hash = 0;

  for (const character of name) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return hash % 6;
}

function formatConversationDate(value) {
  if (!value) return "";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "";

  const now = new Date();

  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  if (date.toDateString() === yesterday.toDateString()) {
    return "Yesterday";
  }

  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== now.getFullYear()
      ? { year: "numeric" }
      : {}),
  });
}

/* =========================================================
   ERP CUSTOMER MANAGEMENT
========================================================= */

function ErpImportTools({ onChanged }) {
  const [source, setSource] = useState("sales_order");
  const [cursor, setCursor] = useState(null);
  const [preview, setPreview] = useState(null);
  const [manualBusy, setManualBusy] = useState(false);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [progress, setProgress] = useState(EMPTY_PROGRESS);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const pauseRef = useRef(false);
  const progressRef = useRef(EMPTY_PROGRESS);

  const importing = manualBusy || bulkRunning;

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      pauseRef.current = true;
    };
  }, []);

  const previewImport = async () => {
    if (busyRef.current) return;

    busyRef.current = true;
    setManualBusy(true);
    setError("");
    setNotice("");
    setPreview(null);

    try {
      const result = getResult(
        await importBharatConnectCustomers({
          source,
          limit: 1,
          dryRun: true,
          ...(cursor ? { afterId: cursor } : {}),
        })
      );

      if (!Array.isArray(result?.results)) {
        throw new Error("Invalid import preview response.");
      }

      if (mountedRef.current) {
        setPreview({
          ...result,
          requestedSource: source,
          requestedCursor: cursor,
        });
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setManualBusy(false);
      }
    }
  };

  const confirmImport = async () => {
    if (
      busyRef.current ||
      preview?.dryRun !== true ||
      !preview.results?.some(item =>
        ["create", "existing"].includes(item.status)
      )
    ) {
      return;
    }

    if (!window.confirm("Import this ERP record?")) return;

    busyRef.current = true;
    setManualBusy(true);
    setError("");

    try {
      const result = getResult(
        await importBharatConnectCustomers({
          source: preview.requestedSource,
          limit: 1,
          dryRun: false,
          ...(preview.requestedCursor
            ? { afterId: preview.requestedCursor }
            : {}),
        })
      );

      if (!Array.isArray(result?.results)) {
        throw new Error("Invalid import result.");
      }

      if (mountedRef.current) {
        setPreview({
          ...result,
          requestedSource: preview.requestedSource,
          requestedCursor: preview.requestedCursor,
        });

        const imported = result.results.filter(
          item => Boolean(item.customerId)
        ).length;

        setNotice(`${imported} ERP record(s) imported.`);
        onChanged?.();
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setManualBusy(false);
      }
    }
  };

  const runBulkImport = async (resume = false) => {
    if (busyRef.current) return;

    if (
      !resume &&
      !window.confirm(
        "Import customers from Sales Orders, Enquiries and Cold Calls?\n\n" +
        "This writes customer/contact records to Bharat Connect " +
        "in the configured database."
      )
    ) {
      return;
    }

    busyRef.current = true;
    pauseRef.current = false;

    setBulkRunning(true);
    setError("");
    setNotice("");
    setPreview(null);

    let current = resume
      ? { ...progressRef.current }
      : { ...EMPTY_PROGRESS, reviewItems: [] };

    progressRef.current = current;
    setProgress(current);

    try {
      while (
        current.sourceIndex < IMPORT_SOURCES.length &&
        !pauseRef.current &&
        mountedRef.current
      ) {
        const selectedSource =
          IMPORT_SOURCES[current.sourceIndex];

        const result = getResult(
          await importBharatConnectCustomers({
            source: selectedSource.value,
            limit: IMPORT_BATCH_SIZE,
            dryRun: false,
            ...(current.cursor
              ? { afterId: current.cursor }
              : {}),
          })
        );

        if (
          !Array.isArray(result?.results) ||
          result.dryRun !== false ||
          result.source !== selectedSource.value
        ) {
          throw new Error("Invalid bulk import response.");
        }

        const nextCursor = result.nextAfterId ?? null;

        if (
          nextCursor &&
          String(nextCursor) === String(current.cursor)
        ) {
          throw new Error("Import cursor did not advance.");
        }

        const reviews = result.results.filter(
          item => item.status === "review"
        );

        current = {
          ...current,

          processed:
            current.processed +
            Number(result.processed ?? result.results.length),

          created:
            current.created +
            result.results.filter(
              item => item.status === "create" && item.customerId
            ).length,

          linked:
            current.linked +
            result.results.filter(
              item => item.status === "existing" && item.customerId
            ).length,

          skipped:
            current.skipped +
            result.results.filter(
              item => item.status === "already_imported"
            ).length,

          review: current.review + reviews.length,

          reviewItems: [
            ...current.reviewItems,
            ...reviews.map(item => ({
              ...item,
              source: selectedSource.label,
            })),
          ].slice(-30),

          cursor: nextCursor,

          sourceIndex: nextCursor
            ? current.sourceIndex
            : current.sourceIndex + 1,
        };

        current.completed =
          current.sourceIndex >= IMPORT_SOURCES.length;

        progressRef.current = current;

        if (mountedRef.current) {
          setProgress(current);
        }

        if (current.completed || pauseRef.current) break;

        await delay(IMPORT_DELAY_MS);
      }

      if (mountedRef.current) {
        setNotice(
          current.completed
            ? "All ERP sources processed successfully."
            : "Import paused. Resume from the current position."
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(getBharatConnectErrorMessage(err));
        setNotice("Import stopped. Resolve the error before resuming.");
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setBulkRunning(false);
        onChanged?.();
      }
    }
  };

  const canResume =
    !bulkRunning &&
    !progress.completed &&
    (
      progress.processed > 0 ||
      progress.sourceIndex > 0 ||
      Boolean(progress.cursor)
    );

  return (
    <details className="bc-v2-admin-tools">
      <summary>
        <Database size={16} />
        ERP customer management

        {bulkRunning && (
          <span className="bc-v2-tool-indicator">
            Import running
          </span>
        )}
      </summary>

      <div className="bc-v2-admin-content">
        {error && (
          <div className="bc-error" role="alert">{error}</div>
        )}

        {notice && (
          <div className="bc-warning" role="status">{notice}</div>
        )}

        <div className="bc-toolbar">
          <select
            className="bc-input"
            value={source}
            disabled={importing}
            aria-label="ERP import source"
            onChange={event => {
              setSource(event.target.value);
              setCursor(null);
              setPreview(null);
            }}
          >
            {IMPORT_SOURCES.map(item => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="bc-button bc-button-secondary"
            disabled={importing}
            onClick={previewImport}
          >
            <Eye size={15} />
            Preview record
          </button>

          <button
            type="button"
            className="bc-button bc-button-secondary"
            disabled={importing || !preview?.nextAfterId}
            onClick={() => {
              setCursor(preview.nextAfterId);
              setPreview(null);
            }}
          >
            Next ERP record
          </button>

          {preview?.dryRun === true &&
            preview.results?.some(item =>
              ["create", "existing"].includes(item.status)
            ) && (
              <button
                type="button"
                className="bc-button bc-button-primary"
                disabled={importing}
                onClick={confirmImport}
              >
                Confirm import
              </button>
            )}
        </div>

        {preview && (
          <div className="bc-v2-review-list">
            {preview.results?.length ? (
              preview.results.map((item, index) => (
                <div
                  className="bc-list-row"
                  key={item.sourceId || index}
                >
                  <div>
                    <strong>{customerName(item)}</strong>
                    <p className="bc-muted">
                      {item.reason || item.reasonCode || ""}
                    </p>
                  </div>

                  <span className="bc-status-label">
                    {String(item.status || "").replace(/_/g, " ")}
                  </span>
                </div>
              ))
            ) : (
              <p className="bc-muted">No ERP records found.</p>
            )}
          </div>
        )}

        <div className="bc-v2-import-stats">
          {[
            ["Processed", progress.processed],
            ["Created", progress.created],
            ["Linked", progress.linked],
            ["Skipped", progress.skipped],
            ["Review", progress.review],
          ].map(([label, value]) => (
            <div key={label}>
              <strong>{value}</strong>
              <span>{label}</span>
            </div>
          ))}
        </div>

        <div className="bc-toolbar">
          {!bulkRunning && (
            <button
              type="button"
              className="bc-button bc-button-primary"
              disabled={manualBusy}
              onClick={() => runBulkImport(false)}
            >
              <Database size={15} />
              Import ERP customers
            </button>
          )}

          {bulkRunning && (
            <button
              type="button"
              className="bc-button bc-button-secondary"
              onClick={() => {
                pauseRef.current = true;
                setNotice("Pausing after the current batch...");
              }}
            >
              <Pause size={15} />
              Pause
            </button>
          )}

          {canResume && (
            <button
              type="button"
              className="bc-button bc-button-secondary"
              disabled={manualBusy}
              onClick={() => runBulkImport(true)}
            >
              <Play size={15} />
              Resume import
            </button>
          )}

          <span className="bc-muted">
            {progress.completed
              ? "Import completed"
              : IMPORT_SOURCES[progress.sourceIndex]?.label}
          </span>
        </div>

        {progress.reviewItems.length > 0 && (
          <details className="bc-v2-review-list">
            <summary>Recent identity reviews</summary>

            {progress.reviewItems.map((item, index) => (
              <div className="bc-list-row" key={index}>
                <div>
                  <strong>{customerName(item)}</strong>

                  <p className="bc-muted">
                    {item.source} ·{" "}
                    {item.reason || item.reasonCode || "Review required"}
                  </p>
                </div>
              </div>
            ))}
          </details>
        )}
      </div>
    </details>
  );
}

/* =========================================================
   CUSTOMER CONVERSATION WORKSPACE
========================================================= */

function CustomerWorkspace({
  user,
  view,
  isAdmin,
  onCompose,
  writeEnabled,
}) {
  const [customers, setCustomers] = useState([]);
  const [mode, setMode] = useState("conversations");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [previousPages, setPreviousPages] = useState([]);

  const [liveStatus, setLiveStatus] =
    useState("connecting");

  const [liveSignal, setLiveSignal] =
    useState({ sequence: 0, event: "" });

  const [updatesAvailable, setUpdatesAvailable] =
    useState(false);

  const listRef = useRef(null);
  const requestRefreshRef = useRef(null);

 const importEnabled =
  process.env.REACT_APP_BHARAT_CONNECT_ERP_IMPORT_ENABLED ===
    "true" &&
  isAdmin &&
  isLocalBharatConnect;

  const refreshCustomers = useCallback(() => {
    setCursor(null);
    setPreviousPages([]);
    setNextCursor(null);
    setUpdatesAvailable(false);
    setRefresh(value => value + 1);
  }, []);

  /* =======================================================
     ONE REAL-TIME CONNECTION FOR THE ENTIRE CHAT WORKSPACE
  ======================================================= */

  useEffect(() => {
    let active = true;

    setLiveStatus("connecting");

    const unsubscribe = subscribeBharatConnectLive({
      view,

      onStatus: status => {
        if (active) setLiveStatus(status);
      },

      onChange: ({ event }) => {
        if (!active) return;

        // Signals are shared with the selected timeline.
        // No customer component needs another connection.

        setLiveSignal(previous => ({
          sequence: previous.sequence + 1,
          event,
        }));

        requestRefreshRef.current?.(event);
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [view]);

  /* =======================================================
     LOAD CUSTOMER LIST WITH SAFE LIVE REFRESH
  ======================================================= */

  useEffect(() => {
    const controller = new AbortController();

    let active = true;
    let running = false;
    let initialized = false;
    let pending = false;
    let liveTimer = null;

    setLoading(true);
    setCustomers([]);
    setNextCursor(null);
    setError("");
    setUpdatesAvailable(false);

    const canRefresh = () => (
      mode !== "directory" &&
      !cursor &&
      !document.hidden &&
      (listRef.current?.scrollTop || 0) < 100
    );

    const scheduleRefresh = () => {
      if (
        !active ||
        !initialized ||
        !pending ||
        running ||
        liveTimer
      ) {
        return;
      }

      liveTimer = setTimeout(() => {
        liveTimer = null;

        if (!active || running || !pending) return;

        if (!canRefresh()) {
          if (mode !== "directory") {
            setUpdatesAvailable(true);
          }

          return;
        }

        pending = false;
        load(true);
      }, LIVE_REFRESH_DELAY);
    };

    const requestRefresh = (event = "change") => {
      if (!active || mode === "directory") return;

      pending = true;

      if (!canRefresh()) {
        if (event === "change") {
          setUpdatesAvailable(true);
        }

        return;
      }

      scheduleRefresh();
    };

    requestRefreshRef.current = requestRefresh;

    const load = async (silent = false) => {
      if (!active || running) return;

      if (silent && !canRefresh()) {
        pending = true;
        return;
      }

      running = true;

      try {
        const parameters = {
          view,
          search: search.trim(),
          limit: PAGE_SIZE,

          ...(mode === "directory"
            ? cursor
              ? { afterId: cursor }
              : {}
            : {
                ...(cursor ? { cursor } : {}),
                ...(mode === "unread"
                  ? { unreadOnly: true }
                  : {}),
              }),
        };

        const response =
          mode === "directory"
            ? await getBharatConnectCustomers(
                parameters,
                { signal: controller.signal }
              )
            : await getBharatConnectActiveConversations(
                parameters,
                { signal: controller.signal }
              );

        const result = getResult(response);

        if (!active) return;

        // Do not move the list while the employee is
        // reading further down the customer directory.

        if (silent && !canRefresh()) {
          pending = true;
          setUpdatesAvailable(true);
          return;
        }

        const rows = Array.isArray(result)
          ? result
          : result?.items ?? result?.customers ?? [];

        setCustomers(
          Array.isArray(rows) ? rows : []
        );

        setNextCursor(
          mode === "directory"
            ? result?.nextAfterId ?? null
            : result?.nextCursor ?? null
        );

        // Preserve selected customer and open conversation.

        setSelected(previous => {
          if (!previous) return previous;

          const updated = rows.find(
            item => getId(item) === getId(previous)
          );

          return updated
            ? { ...previous, ...updated }
            : previous;
        });

        setError("");
        setUpdatesAvailable(false);

      } catch (err) {
        if (active && !controller.signal.aborted) {
          setError(getBharatConnectErrorMessage(err));
        }
      } finally {
        running = false;
        initialized = true;

        if (active) {
          setLoading(false);
          scheduleRefresh();
        }
      }
    };

    const timer = setTimeout(
      () => load(false),
      280
    );

    // Fallback refresh handles temporary stream outages
    // and manual customer mapping changes.

    const interval =
      mode !== "directory" && !cursor
        ? setInterval(
            () => requestRefresh("poll"),
            REFRESH_INTERVAL
          )
        : null;

    const onVisible = () => {
      if (!document.hidden) {
        requestRefresh("ready");
      }
    };

    document.addEventListener(
      "visibilitychange",
      onVisible
    );

    return () => {
      active = false;
      controller.abort();

      clearTimeout(timer);
      clearTimeout(liveTimer);

      if (interval) clearInterval(interval);

      document.removeEventListener(
        "visibilitychange",
        onVisible
      );

      if (
        requestRefreshRef.current === requestRefresh
      ) {
        requestRefreshRef.current = null;
      }
    };
  }, [view, mode, cursor, search, refresh]);

  const changeMode = value => {
    if (value === mode) return;

    setMode(value);
    setCursor(null);
    setPreviousPages([]);
    setNextCursor(null);
    setUpdatesAvailable(false);
    setLoading(true);
  };

  const changeSearch = value => {
    setSearch(value);
    setCursor(null);
    setPreviousPages([]);
    setNextCursor(null);
    setUpdatesAvailable(false);
    setLoading(true);
  };

  const nextPage = () => {
    if (loading || !nextCursor) return;

    setPreviousPages(pages => [...pages, cursor]);
    setCursor(nextCursor);
    setNextCursor(null);
    setLoading(true);
  };

  const previousPage = () => {
    if (loading || !previousPages.length) return;

    setCursor(previousPages[previousPages.length - 1]);
    setPreviousPages(pages => pages.slice(0, -1));
    setNextCursor(null);
    setLoading(true);
  };

  const liveLabel =
    liveStatus === "connected"
      ? "Live updates connected"
      : liveStatus === "authentication_required"
      ? "Session renewal required"
      : "Automatic refresh available";

  return (
    <div className="bc-workspace bc-customer-workspace-v2">
      {importEnabled && (
        <ErpImportTools onChanged={refreshCustomers} />
      )}

      <div
        className={[
          "bc-chat-layout",
          "bc-chat-v2",
          selected ? "bc-chat-open" : "",
        ].join(" ")}
      >
        <aside className="bc-directory">
          <header className="bc-directory-header">
            <div className="bc-v2-directory-title">
              <div>
                <h2>Customers</h2>

                <span>
                  {isAdmin
                    ? "Company communications"
                    : "My customer conversations"}
                </span>
              </div>

              <button
                type="button"
                className="bc-icon-button bc-v2-icon"
                title="Refresh customer list"
                aria-label="Refresh customer list"
                onClick={refreshCustomers}
              >
                <RefreshCw
                  size={18}
                  className={loading ? "bc-v2-spin" : ""}
                />
              </button>
            </div>

            <div className="bc-search-box bc-v2-search">
              <Search size={17} />

              <input
                type="search"
                placeholder="Search customer..."
                aria-label="Search customer by name"
                maxLength={100}
                value={search}
                onChange={event =>
                  changeSearch(event.target.value)
                }
              />

              {search && (
                <button
                  type="button"
                  className="bc-v2-clear"
                  aria-label="Clear customer search"
                  onClick={() => changeSearch("")}
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <nav
              className="bc-v2-filters"
              aria-label="Customer list filters"
            >
              {[
                ["conversations", "Recent"],
                ["unread", "Unread"],
                ["directory", "All customers"],
              ].map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  className={mode === value ? "active" : ""}
                  aria-pressed={mode === value}
                  onClick={() => changeMode(value)}
                >
                  {label}
                </button>
              ))}
            </nav>
          </header>

          {updatesAvailable && mode !== "directory" && (
            <div className="bc-v2-refresh-status">
              <button
                type="button"
                className="bc-v2-text-action"
                onClick={() => {
                  if (listRef.current) {
                    listRef.current.scrollTop = 0;
                  }

                  refreshCustomers();
                }}
              >
                <RefreshCw size={14} />
                Conversation updates available
              </button>
            </div>
          )}

          {error && (
            <div className="bc-v2-list-error" role="alert">
              {error}

              <button
                type="button"
                onClick={refreshCustomers}
              >
                Retry
              </button>
            </div>
          )}

          <div
            className="bc-directory-list"
            ref={listRef}
            onScroll={() => {
              if (
                updatesAvailable &&
                !cursor &&
                mode !== "directory" &&
                (listRef.current?.scrollTop || 0) < 100
              ) {
                requestRefreshRef.current?.("ready");
              }
            }}
          >
            {loading && customers.length === 0 && (
              <div className="bc-v2-skeleton-list">
                {Array.from({ length: 7 }, (_, index) => (
                  <div
                    className="bc-v2-skeleton-row"
                    key={index}
                  >
                    <i />
                    <div><span /><span /></div>
                  </div>
                ))}
              </div>
            )}

            {!loading && !customers.length && !error && (
              <div className="bc-v2-directory-empty">
                {mode === "directory"
                  ? <Users size={30} />
                  : <MessageSquare size={30} />}

                <strong>
                  {search
                    ? "No matching customers"
                    : mode === "unread"
                    ? "You're all caught up"
                    : "No conversations found"}
                </strong>

                <p>
                  {search
                    ? "Try another customer name."
                    : "Customer emails appear here after synchronization and matching."}
                </p>
              </div>
            )}

            {customers.map(customer => {
              const id = getId(customer);
              const name = customerName(customer);
              const latest = customer.latestMessage || {};
              const unread = Number(customer.unreadCount || 0);

              const isSelected = id === getId(selected);

              return (
                <button
                  type="button"
                  key={id}
                  className={[
                    "bc-customer-row",
                    isSelected ? "is-selected" : "",
                    unread > 0 ? "has-unread" : "",
                  ].join(" ")}
                  aria-pressed={isSelected}
                  onClick={() => setSelected(customer)}
                >
                  <div
                    className={`bc-avatar bc-v2-avatar bc-avatar-${avatarColor(name)}`}
                  >
                    {initials(name)}
                  </div>

                  <div className="bc-customer-info">
                    <div className="bc-v2-customer-top">
                      <strong title={name}>{name}</strong>

                      <time>
                        {formatConversationDate(
                          customer.lastCommunicationAt
                        )}
                      </time>
                    </div>

                    <div className="bc-v2-customer-bottom">
                      <span className="bc-v2-customer-preview">
                        {latest.hasAttachments && (
                          <Paperclip size={13} />
                        )}

                        <span>
                          {latest.subject ||
                            latest.snippet ||
                            (mode === "directory"
                              ? customer.customerType === "prospect"
                                ? "Prospect"
                                : "ERP customer"
                              : "Customer conversation")}
                        </span>
                      </span>

                      {unread > 0 && (
                        <span
                          className="bc-unread-count"
                          aria-label={`${unread} unread emails`}
                        >
                          {unread > 99 ? "99+" : unread}
                        </span>
                      )}
                    </div>

                    {latest.subject && latest.snippet && (
                      <div className="bc-v2-customer-snippet">
                        {latest.snippet}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <footer
            className="bc-v2-directory-footer"
            title={liveLabel}
          >
            <span>
              {loading
                ? "Loading..."
                : `${customers.length} customers`}
            </span>

            <div>
              <button
                type="button"
                className="bc-v2-page-button"
                aria-label="Previous customer page"
                disabled={loading || !previousPages.length}
                onClick={previousPage}
              >
                <ChevronLeft size={17} />
              </button>

              <span>{previousPages.length + 1}</span>

              <button
                type="button"
                className="bc-v2-page-button"
                aria-label="Next customer page"
                disabled={loading || !nextCursor}
                onClick={nextPage}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </footer>
        </aside>

        <section className="bc-conversation">
          {selected ? (
            <BharatConnectTimeline
              key={`${view}:${getId(selected)}`}
              customer={selected}
              user={user}
              view={view}
              onCompose={onCompose}
              writeEnabled={writeEnabled}
              onBack={() => setSelected(null)}
              onRefreshCustomers={refreshCustomers}
              liveSignal={liveSignal}
              liveStatus={liveStatus}
            />
          ) : (
            <div className="bc-v2-welcome">
              <div className="bc-v2-welcome-icon">
                <MessageSquare size={39} strokeWidth={1.5} />
              </div>

              <h2>Customer conversations</h2>

              <p>
                Select a customer to view their communication
                history, emails and attachments in one place.
              </p>

              <div className="bc-v2-welcome-features">
                <span>
                  <Building2 size={16} />
                  Customer history
                </span>

                <span>
                  <Search size={16} />
                  Searchable emails
                </span>

                <span>
                  <Paperclip size={16} />
                  Documents
                </span>
              </div>

              <div className="bc-v2-refresh-status">
                <span>
                  {liveStatus === "connected" && (
                    <i className="bc-v2-status-dot" />
                  )}
                  {liveLabel}
                </span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/* =========================================================
   AUTHORIZED ENTRY COMPONENT
========================================================= */

export default function BharatConnectCustomers({
  user,
  onCompose,
  writeEnabled = false,
}) {
  const isAdmin =
    String(user?.role || "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_") === "super_admin";

  const view = isAdmin
    ? "all_customers"
    : "my_mailbox";

  return (
    <CustomerWorkspace
      key={`${user?._id ?? user?.id ?? "user"}:${view}`}
      user={user}
      isAdmin={isAdmin}
      view={view}
      onCompose={onCompose}
      writeEnabled={writeEnabled}
    />
  );
}