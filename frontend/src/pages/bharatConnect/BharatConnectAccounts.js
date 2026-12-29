import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  Mail, Plus, ShieldCheck, RefreshCw,
  Unplug, Pause, Play, Clock, History,
  AlertCircle, CheckCircle2, Database, Search,
} from "lucide-react";

import {
  getBharatConnectAccounts,
  getBharatConnectErpReviews,
  setBharatConnectSyncPaused,
  startBharatConnectOAuth,
  approveBharatConnectAccount,
  disconnectBharatConnectAccount,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

const REFRESH_INTERVAL = 15000;

const numberFormatter =
  new Intl.NumberFormat("en-IN");

function formatCount(value) {
  return typeof value === "number" &&
    Number.isFinite(value)
    ? numberFormatter.format(value)
    : "—";
}

function getResult(response) {
  if (response?.success === false) {
    throw new Error(
      response.message || "Operation failed."
    );
  }

  return response?.data ?? response;
}

function getId(account) {
  return String(account?._id ?? account?.id ?? "");
}

function getEmail(account) {
  return (
    account?.emailAddress ||
    account?.email ||
    account?.gmailEmail ||
    "Email unavailable"
  );
}

function getOwnerId(account) {
  return String(
    account?.userId?._id ??
    account?.userId?.id ??
    account?.userId ??
    ""
  );
}

function formatDate(value, dateOnly = false) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Not available";
  }

  const options = {
    day: "numeric",
    month: "short",
    year: "numeric",

    ...(!dateOnly
      ? {
          hour: "2-digit",
          minute: "2-digit",
        }
      : {}),
  };

  return dateOnly
    ? date.toLocaleDateString("en-IN", options)
    : date.toLocaleString("en-IN", options);
}

function formatStatus(value) {
  return String(value || "Unknown")
    .replace(/_/g, " ")
    .replace(/^\w/, character =>
      character.toUpperCase()
    );
}

/* =========================================================
   SYNCHRONIZATION HEALTH
========================================================= */

function getHealth(account) {
  const sync = account.sync;

  if (account.businessUseApproved !== true) {
    return {
      label: "Approval required",
      tone: "amber",
      key: "approval_required",
    };
  }

  if (
    account.connectionStatus === "reauthorization_required" ||
    sync?.syncStatus === "reauthorization_required"
  ) {
    return {
      label: "Reconnect required",
      tone: "red",
      key: "reauthorization_required",
    };
  }

  if (account.connectionStatus !== "connected") {
    return {
      label: formatStatus(account.connectionStatus),
      tone: "red",
      key: "disconnected",
    };
  }

  if (!account.syncEnabled) {
    return {
      label: "Sync disabled",
      tone: "gray",
      key: "disabled",
    };
  }

  if (sync?.syncStatus === "paused") {
    return {
      label: "Sync paused",
      tone: "amber",
      key: "paused",
    };
  }

  const health = account.syncHealth;

  const states = {
    healthy: {
      label: "Synchronization healthy",
      tone: "green",
    },

    importing_history: {
      label: "Live sync · importing history",
      tone: "blue",
    },

    retrying: {
      label: "Retry scheduled",
      tone: "amber",
    },

    recovering: {
      label: "Recovering synchronization",
      tone: "amber",
    },

    stale: {
      label: "Sync needs attention",
      tone: "red",
    },

    waiting_for_live_sync: {
      label: "Waiting for live sync",
      tone: "amber",
    },

    not_initialized: {
      label: "Not initialized",
      tone: "gray",
    },
  };

  if (states[health]) {
    return {
      ...states[health],
      key: health,
    };
  }

  if (!sync) {
    return {
      label: "Waiting for sync",
      tone: "gray",
      key: "not_initialized",
    };
  }

  if (
    sync.syncStatus === "retry_wait" ||
    sync.syncStatus === "failed" ||
    sync.lastErrorCode
  ) {
    return {
      label: "Sync error / retry pending",
      tone: "amber",
      key: "retrying",
    };
  }

  if (sync.syncStatus === "full_resync_required") {
    return {
      label: "Recovery required",
      tone: "amber",
      key: "recovering",
    };
  }

  if (!sync.initialSyncCompleted) {
    return {
      label: "Historical import pending",
      tone: "blue",
      key: "importing_history",
    };
  }

  return {
    label: "History complete",
    tone: "gray",
    key: "health_unavailable",
  };
}

/* =========================================================
   GMAIL PUSH WATCH STATUS

   Watch registration is not proof that the subscriber
   or synchronization worker is currently running.
========================================================= */

function getPushHealth(account) {
  const sync = account.sync || {};

  if (
    !account.businessUseApproved ||
    !account.syncEnabled ||
    account.connectionStatus !== "connected" ||
    sync.syncStatus === "paused"
  ) {
    return {
      label: "Disabled / paused",
      tone: "gray",
      key: "disabled",
    };
  }

  const states = {
    polling_only: {
      label: "Scheduled sync only",
      tone: "gray",
    },

    watch_pending: {
      label: "Waiting for registration",
      tone: "amber",
    },

    watch_registered: {
      label: "Watch registered",
      tone: "green",
    },

    watch_retrying: {
      label: "Watch retry scheduled",
      tone: "amber",
    },

    watch_expired: {
      label: "Watch expired",
      tone: "red",
    },

    not_initialized: {
      label: "Not initialized",
      tone: "gray",
    },
  };

  const key = account.pushStatus;

  if (key === "watch_registered") {
    const expiresAt = new Date(
      sync.watchExpiresAt || 0
    ).getTime();

    if (!Number.isFinite(expiresAt) || !expiresAt) {
      return {
        label: "Watch status unavailable",
        tone: "gray",
        key: "unavailable",
      };
    }

    if (expiresAt <= Date.now()) {
      return {
        ...states.watch_expired,
        key: "watch_expired",
      };
    }
  }

  if (states[key]) {
    return {
      ...states[key],
      key,
    };
  }

  return {
    label: "Status unavailable",
    tone: "gray",
    key: "unavailable",
  };
}

/* =========================================================
   INDIVIDUAL GMAIL ACCOUNT CARD
========================================================= */

function AccountCard({
  account,
  isAdmin,
  userId,
  busy,
  writeEnabled,
  approvalEnabled,
  oauthEnabled,
  onApprove,
  onDisconnect,
  onChangeSync,
  onConnect,
}) {
  const sync = account.sync || {};

  const health = getHealth(account);
  const push = getPushHealth(account);

  const email = getEmail(account);

  const ownerId = getOwnerId(account);

  const isOwner = Boolean(
    userId &&
    ownerId &&
    String(userId) === ownerId
  );

  const connected =
    account.connectionStatus === "connected";

  const approved =
    account.businessUseApproved === true;

  const historyCompleted =
    sync.initialSyncCompleted === true;

  const paused =
    sync.syncStatus === "paused";

  const failedMessages =
    sync.totalMessagesFailed;

  const needsReconnect =
    account.connectionStatus === "reauthorization_required" ||
    sync.syncStatus === "reauthorization_required" ||
    account.connectionStatus === "error" ||
    account.connectionStatus === "disconnected";

  const canControlSync =
    (isOwner || isAdmin) &&
    approved &&
    connected &&
    account.syncEnabled === true &&
    Boolean(account.sync) &&
    !needsReconnect;

  return (
    <section className="bc-account-v3-card">

      {/* ACCOUNT IDENTITY */}

      <div className="bc-account-v3-header">
        <span className="bc-account-v3-avatar">
          <Mail size={21} />
        </span>

        <div className="bc-account-v3-identity">
          <strong title={email}>{email}</strong>

          <small>
            {account.displayName ||
              account.ownerName ||
              (isOwner
                ? "My Gmail account"
                : "Company Gmail account")}
          </small>
        </div>

        <span className={`bc-health-tag ${health.tone}`}>
          <i />
          {health.label}
        </span>
      </div>

      {/* HISTORICAL IMPORT */}

      <div className="bc-account-history">
        <div className="bc-account-history-top">
          <span>
            <History size={16} />
            Historical import
          </span>

          <strong className={historyCompleted ? "complete" : ""}>
            {historyCompleted
              ? "Completed"
              : paused
              ? "Paused"
              : account.sync
              ? "Incomplete"
              : "Not initialized"}
          </strong>
        </div>

        <div
          className={[
            "bc-account-progress-track",
            historyCompleted ? "completed" : "",
            health.key === "importing_history"
              ? "importing"
              : "",
          ].join(" ")}
          aria-label={
            historyCompleted
              ? "Historical import complete"
              : "Historical import incomplete; percentage unavailable"
          }
        >
          <span />
        </div>

        <div className="bc-account-history-date">
          <span>Import from</span>
          <strong>{formatDate(sync.importFromDate, true)}</strong>
        </div>

        {historyCompleted && sync.initialSyncCompletedAt && (
          <div className="bc-account-history-date">
            <span>Completed on</span>

            <strong>
              {formatDate(sync.initialSyncCompletedAt, true)}
            </strong>
          </div>
        )}
      </div>

      {/* SYNCHRONIZATION COUNTERS */}

      <div className="bc-account-v3-counters">
        <div>
          <strong>
            {formatCount(sync.totalMessagesProcessed)}
          </strong>
          <small>Processed</small>
        </div>

        <div>
          <strong>
            {formatCount(sync.totalMessagesImported)}
          </strong>
          <small>Imported</small>
        </div>

        <div
          className={
            Number(failedMessages || 0) > 0
              ? "has-failures"
              : ""
          }
        >
          <strong>{formatCount(failedMessages)}</strong>
          <small>Failed</small>
        </div>
      </div>

      {/* REAL-TIME WATCH AND SYNCHRONIZATION DETAILS */}

      <div className="bc-account-v3-details">
        <div>
          <span>Google connection</span>
          <strong>{formatStatus(account.connectionStatus)}</strong>
        </div>

        <div>
          <span>Business approval</span>

          <strong className={approved ? "positive" : ""}>
            {approved ? "Approved" : "Pending approval"}
          </strong>
        </div>

        <div>
          <span>Synchronization</span>

          <strong
            className={
              account.syncEnabled && !paused
                ? "positive"
                : ""
            }
          >
            {paused
              ? "Paused"
              : account.syncEnabled
              ? "Enabled"
              : "Disabled"}
          </strong>
        </div>

        <div>
          <span>Gmail push notifications</span>

          <strong className={push.tone === "green" ? "positive" : ""}>
            {push.label}
          </strong>
        </div>

        <div>
          <span>Last push received</span>

          <strong>
            {sync.lastPushReceivedAt
              ? formatDate(sync.lastPushReceivedAt)
              : "No notification recorded"}
          </strong>
        </div>

        {sync.watchExpiresAt && (
          <div>
            <span>Watch expires</span>
            <strong>{formatDate(sync.watchExpiresAt)}</strong>
          </div>
        )}

        {sync.watchRenewAt && (
          <div>
            <span>Next watch renewal</span>
            <strong>{formatDate(sync.watchRenewAt)}</strong>
          </div>
        )}

        <div>
          <span>Account sending permission</span>

          <strong>
            {account.sendEnabled ? "Enabled" : "Disabled"}
          </strong>
        </div>

        <div>
          <span>Worker state</span>
          <strong>{formatStatus(sync.syncStatus)}</strong>
        </div>

        <div>
          <span>Last live history check</span>

          <strong>
            {formatDate(sync.lastSyncCompletedAt)}
          </strong>
        </div>

        <div>
          <span>Last successful sync</span>

          <strong>
            {formatDate(
              sync.lastSuccessfulSyncAt ||
              account.lastSuccessfulSyncAt
            )}
          </strong>
        </div>

        <div>
          <span>Next scheduled check</span>

          <strong>
            {paused ||
              !account.syncEnabled ||
              needsReconnect
              ? "Not scheduled"
              : formatDate(sync.nextSyncAt)}
          </strong>
        </div>
      </div>

      {/* PUSH REGISTRATION WARNING */}

      {sync.watchErrorCode &&
        push.key !== "disabled" &&
        push.key !== "polling_only" && (
          <div className="bc-account-sync-error">
            <AlertCircle size={17} />

            <div>
              <strong>Push registration warning</strong>
              <span>{sync.watchErrorCode}</span>
              <small>
                Scheduled Gmail history checks remain available
                while push registration is retried.
              </small>
            </div>
          </div>
        )}

      {/* SYNCHRONIZATION ERRORS */}

      {(sync.lastErrorCode ||
        health.key === "stale" ||
        health.key === "reauthorization_required") && (
        <div className="bc-account-sync-error">
          <AlertCircle size={17} />

          <div>
            <strong>{health.label}</strong>

            {sync.lastErrorCode && (
              <span>{sync.lastErrorCode}</span>
            )}

            {sync.lastErrorAt && (
              <small>{formatDate(sync.lastErrorAt)}</small>
            )}

            {Number(sync.consecutiveFailures || 0) > 0 && (
              <small>
                {sync.consecutiveFailures} consecutive failure(s)
              </small>
            )}
          </div>
        </div>
      )}

      {/* ACCOUNT ACTIONS */}

      <div className="bc-account-v3-actions">
        {isAdmin && !approved && connected && (
          <button
            type="button"
            className="bc-button bc-button-primary"
            disabled={!approvalEnabled || busy}
            onClick={() => onApprove(account)}
          >
            <ShieldCheck size={15} />
            Approve
          </button>
        )}

        {canControlSync && (
          <button
            type="button"
            className="bc-button bc-button-secondary"
            disabled={busy}
            onClick={() => onChangeSync(account)}
          >
            {paused ? <Play size={15} /> : <Pause size={15} />}

            {paused ? "Resume sync" : "Pause sync"}
          </button>
        )}

        {isOwner && needsReconnect && (
          <button
            type="button"
            className="bc-button bc-button-primary"
            disabled={!oauthEnabled || busy}
            onClick={() => onConnect(account)}
          >
            <RefreshCw size={15} />
            Reconnect
          </button>
        )}

        {isOwner &&
          account.connectionStatus !== "disconnected" && (
            <button
              type="button"
              className="bc-button bc-button-secondary"
              disabled={!writeEnabled || busy}
              onClick={() => onDisconnect(account)}
            >
              <Unplug size={15} />
              Disconnect
            </button>
          )}
      </div>
    </section>
  );
}

/* =========================================================
   GMAIL ACCOUNT MANAGEMENT
========================================================= */

function BharatConnectAccounts({
  user,
  writeEnabled = false,
  oauthEnabled = false,
  approvalEnabled = false,
}) {
  const isAdmin =
    String(user?.role || "")
      .trim()
      .toLowerCase() === "super_admin";

  const userId = String(
    user?._id ?? user?.id ?? ""
  );

  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const [updatedAt, setUpdatedAt] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState("");

  const [reviews, setReviews] = useState(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");

  const mountedRef = useRef(true);
  const actionLock = useRef(false);
  const reviewLock = useRef(false);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  /* =======================================================
     ACCOUNT STATUS REFRESH

     Account status is read from MongoDB.
     This does not initiate Gmail synchronization.
  ======================================================= */

  useEffect(() => {
    const controller = new AbortController();

    let active = true;
    let running = false;

    setLoading(true);
    setError("");

    const load = async (silent = false) => {
      if (
        !active ||
        running ||
        (silent && (
          document.hidden ||
          actionLock.current
        ))
      ) {
        return;
      }

      running = true;

      try {
        const result = getResult(
          await getBharatConnectAccounts(
            {},
            { signal: controller.signal }
          )
        );

        const rows = Array.isArray(result)
          ? result
          : result?.accounts ?? result?.items ?? [];

        if (active) {
          setAccounts(
            Array.isArray(rows) ? rows : []
          );

          setUpdatedAt(new Date());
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

    const interval = setInterval(
      () => load(true),
      REFRESH_INTERVAL
    );

    const onVisibility = () => {
      if (!document.hidden) {
        load(true);
      }
    };

    document.addEventListener(
      "visibilitychange",
      onVisibility
    );

    return () => {
      active = false;

      controller.abort();
      clearInterval(interval);

      document.removeEventListener(
        "visibilitychange",
        onVisibility
      );
    };
  }, [userId, isAdmin, refresh]);

  const ownsAccount = account => {
    const ownerId = getOwnerId(account);

    return Boolean(
      userId &&
      ownerId &&
      userId === ownerId
    );
  };

  /* =======================================================
     GOOGLE OAUTH
  ======================================================= */

  const connectGmail = async (account = null) => {
    if (
      !oauthEnabled ||
      actionLock.current ||
      (account && !ownsAccount(account))
    ) {
      return;
    }

    const confirmed = window.confirm(
      (
        account
          ? `Reconnect ${getEmail(account)}?\n\n` +
            "Select this same company Gmail account on Google's authorization screen.\n\n"
          : "Connect an authorized company Gmail account?\n\n"
      ) +
      "Bharat Connect requests permission to read emails, " +
      "threads and attachments.\n\n" +
      "Email sending is disabled. " +
      "Authorized business communication may be accessible to " +
      "approved company administrators.\n\n" +
      "Synchronization requires business approval."
    );

    if (!confirmed) return;

    actionLock.current = true;
    setBusy(true);
    setActionError("");
    setNotice("");

    try {
      const result = getResult(
        await startBharatConnectOAuth({
          consentAccepted: true,
        })
      );

      const authorizationUrl =
        result?.authorizationUrl ||
        result?.authUrl ||
        result?.url;

      if (!authorizationUrl) {
        throw new Error(
          "Google authorization URL was not returned."
        );
      }

      const url = new URL(authorizationUrl);

      if (
        url.protocol !== "https:" ||
        url.hostname !== "accounts.google.com" ||
        url.username ||
        url.password
      ) {
        throw new Error(
          "Invalid Google authorization URL."
        );
      }

      if (mountedRef.current) {
        window.location.assign(url.href);
      }
    } catch (err) {
      if (mountedRef.current) {
        setActionError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      actionLock.current = false;

      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  /* =======================================================
     ACCOUNT ADMINISTRATION
  ======================================================= */

  const accountAction = async (account, action) => {
    if (actionLock.current) return;

    const id = getId(account);

    if (!id) {
      setActionError("Invalid Gmail account.");
      return;
    }

    const approved =
      account.businessUseApproved === true;

    const connected =
      account.connectionStatus === "connected";

    if (
      action === "approve" &&
      (
        !isAdmin ||
        !approvalEnabled ||
        approved ||
        !connected
      )
    ) {
      return;
    }

    if (
      action === "disconnect" &&
      (
        !writeEnabled ||
        !ownsAccount(account) ||
        account.connectionStatus === "disconnected"
      )
    ) {
      return;
    }

    if (action === "sync") {
      if (
        (!isAdmin && !ownsAccount(account)) ||
        !approved ||
        !connected ||
        !account.syncEnabled ||
        !account.sync ||
        account.sync.syncStatus === "reauthorization_required"
      ) {
        return;
      }
    }

    if (
      !["approve", "disconnect", "sync"].includes(action)
    ) {
      return;
    }

    const pause =
      account.sync?.syncStatus !== "paused";

    let confirmation;

    if (action === "approve") {
      confirmation =
        `Approve ${getEmail(account)} for business synchronization?\n\n` +
        "Authorized business email may be accessible to company administrators.";

    } else if (action === "disconnect") {
      confirmation =
        `Disconnect ${getEmail(account)} from Bharat Connect?`;

    } else {
      confirmation = pause
        ? `Pause synchronization for ${getEmail(account)}?\n\n` +
          "New emails will not be imported until synchronization is resumed."
        : `Resume synchronization for ${getEmail(account)}?\n\n` +
          "The backend will continue using its existing checkpoints.";
    }

    if (!window.confirm(confirmation)) {
      return;
    }

    actionLock.current = true;

    setBusy(true);
    setActionError("");
    setNotice("");

    try {
      if (action === "approve") {
        getResult(
          await approveBharatConnectAccount(id)
        );
      }

      if (action === "disconnect") {
        getResult(
          await disconnectBharatConnectAccount(id)
        );
      }

      if (action === "sync") {
        getResult(
          await setBharatConnectSyncPaused(id, pause)
        );
      }

      if (mountedRef.current) {
        setNotice(
          action === "approve"
            ? "Business account approved."
            : action === "disconnect"
            ? "Gmail account disconnected."
            : pause
            ? "Synchronization paused."
            : "Synchronization resume requested."
        );

        setRefresh(value => value + 1);
      }
    } catch (err) {
      if (mountedRef.current) {
        setActionError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      actionLock.current = false;

      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  /* =======================================================
     ERP CUSTOMER IDENTITY REVIEWS
  ======================================================= */

  const loadReviews = async () => {
    if (!isAdmin || reviewLock.current) return;

    reviewLock.current = true;

    setReviewLoading(true);
    setReviewError("");

    try {
      const result = getResult(
        await getBharatConnectErpReviews()
      );

      if (mountedRef.current) {
        setReviews(
          Array.isArray(result?.items)
            ? result.items
            : []
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        setReviewError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      reviewLock.current = false;

      if (mountedRef.current) {
        setReviewLoading(false);
      }
    }
  };

  /* =======================================================
     ACCOUNT SUMMARY
  ======================================================= */

  const connectedAccounts = accounts.filter(
    account =>
      account.connectionStatus === "connected"
  );

  const historyComplete = accounts.filter(
    account =>
      account.businessUseApproved === true &&
      account.sync?.initialSyncCompleted === true
  );

  const importing = accounts.filter(
    account =>
      getHealth(account).key === "importing_history"
  );

  const attention = accounts.filter(account => {
    const health = getHealth(account).key;

    const push = getPushHealth(account).key;

    return (
      [
        "approval_required",
        "reauthorization_required",
        "retrying",
        "recovering",
        "stale",
        "disconnected",
        "not_initialized",
        "waiting_for_live_sync",
      ].includes(health) ||

      [
        "watch_retrying",
        "watch_expired",
      ].includes(push)
    );
  });

  const filteredAccounts = accounts.filter(
    account =>
      `${getEmail(account)} ${account.displayName || ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase())
  );

  return (
    <div className="bc-workspace bc-accounts-v3">

      <header className="bc-v3-section-header">
        <div>
          <h2>Gmail accounts</h2>

          <p>
            Manage connections, push notifications, permissions
            and email synchronization.
          </p>
        </div>

        <div className="bc-v3-header-actions">
          <button
            type="button"
            className="bc-v3-icon-btn"
            aria-label="Refresh account status"
            title="Refresh status"
            disabled={loading || busy}
            onClick={() =>
              setRefresh(value => value + 1)
            }
          >
            <RefreshCw
              size={18}
              className={loading ? "bc-v2-spin" : ""}
            />
          </button>

          <button
            type="button"
            className="bc-button bc-button-primary"
            disabled={!oauthEnabled || busy}
            onClick={() => connectGmail()}
          >
            <Plus size={17} />
            Connect Gmail
          </button>
        </div>
      </header>

      {error && (
        <div className="bc-error" role="alert">{error}</div>
      )}

      {actionError && (
        <div className="bc-error" role="alert">{actionError}</div>
      )}

      {notice && (
        <div className="bc-success" role="status">{notice}</div>
      )}

      <div className="bc-account-summary">
        {[
          {
            label: "Connected",
            value: connectedAccounts.length,
            icon: Mail,
            tone: "green",
          },
          {
            label: "History complete",
            value: historyComplete.length,
            icon: CheckCircle2,
            tone: "green",
          },
          {
            label: "Importing / pending",
            value: importing.length,
            icon: History,
            tone: "blue",
          },
          {
            label: "Needs attention",
            value: attention.length,
            icon: AlertCircle,
            tone: "amber",
          },
        ].map(item => {
          const Icon = item.icon;

          return (
            <div
              key={item.label}
              className="bc-account-summary-item"
            >
              <span className={`bc-dash-icon ${item.tone}`}>
                <Icon size={20} />
              </span>

              <div>
                <strong>
                  {loading && !updatedAt ? "—" : item.value}
                </strong>

                <small>{item.label}</small>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bc-account-list-toolbar">
        <div className="bc-mb-search">
          <Search size={17} />

          <input
            type="search"
            value={search}
            placeholder="Search Gmail account..."
            aria-label="Search Gmail accounts"
            maxLength={320}
            onChange={event =>
              setSearch(event.target.value)
            }
          />
        </div>

        <span className="bc-account-status-caption">
          <Clock size={14} />

          {updatedAt
            ? `Status updated ${updatedAt.toLocaleTimeString(
                "en-IN",
                {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                }
              )}`
            : "Awaiting account status"}
        </span>
      </div>

      {loading && !accounts.length && (
        <p className="bc-v3-loading">
          <RefreshCw
            size={17}
            className="bc-v2-spin"
          />
          Loading Gmail accounts...
        </p>
      )}

      {!loading &&
        !filteredAccounts.length &&
        !error && (
          <div className="bc-v3-empty bc-v3-panel">
            <Mail size={35} />

            <h3>
              {search
                ? "No matching accounts"
                : "No Gmail accounts connected"}
            </h3>

            <p>
              {search
                ? "Try another account name."
                : "Connect an authorized company Gmail account."}
            </p>
          </div>
        )}

      <div className="bc-account-v3-grid">
        {filteredAccounts.map(account => (
          <AccountCard
            key={getId(account)}
            account={account}
            userId={userId}
            isAdmin={isAdmin}
            busy={busy}
            writeEnabled={writeEnabled}
            approvalEnabled={approvalEnabled}
            oauthEnabled={oauthEnabled}
            onConnect={connectGmail}
            onApprove={item => accountAction(item, "approve")}
            onDisconnect={item => accountAction(item, "disconnect")}
            onChangeSync={item => accountAction(item, "sync")}
          />
        ))}
      </div>

      {isAdmin && (
        <details className="bc-v3-panel bc-account-reviews">
          <summary>
            <Database size={19} />

            <div>
              <strong>Customer identity reviews</strong>
              <small>ERP customer records requiring verification</small>
            </div>
          </summary>

          <div className="bc-account-review-content">
            <button
              type="button"
              className="bc-button bc-button-secondary"
              disabled={reviewLoading}
              onClick={loadReviews}
            >
              <RefreshCw
                size={15}
                className={reviewLoading ? "bc-v2-spin" : ""}
              />

              {reviewLoading
                ? "Loading..."
                : "Load pending reviews"}
            </button>

            {reviewError && (
              <div className="bc-error" role="alert">
                {reviewError}
              </div>
            )}

            {reviews && (
              <div>
                {!reviews.length && (
                  <p className="bc-muted">
                    No pending incremental ERP reviews.
                  </p>
                )}

                {reviews.map(review => (
                  <div
                    className="bc-account-review-row"
                    key={review._id}
                  >
                    <strong>
                      {review.companyName || "Unnamed customer"}
                    </strong>

                    <span>
                      {formatStatus(review.source)}
                      {" · "}
                      {formatStatus(review.reason)}
                    </span>

                    {review.updatedAt && (
                      <small>{formatDate(review.updatedAt)}</small>
                    )}
                  </div>
                ))}

                {reviews.length === 50 && (
                  <p className="bc-muted">
                    Showing the latest 50 pending reviews.
                  </p>
                )}
              </div>
            )}
          </div>
        </details>
      )}

      <footer className="bc-account-bottom-note">
        <ShieldCheck size={15} />

        Account status refreshes every 15 seconds.
        Gmail push and historical synchronization are
        controlled by the backend worker.
      </footer>
    </div>
  );
}

export default BharatConnectAccounts;