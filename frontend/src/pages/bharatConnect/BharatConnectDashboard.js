import React, {
  useEffect,
  useState,
} from "react";

import {
  Users,
  Mail,
  Clock,
  RefreshCw,
  AlertCircle,
  Building2,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRight,
  Inbox,
  CalendarClock,
  ShieldCheck,
} from "lucide-react";

import {
  getBharatConnectDashboard,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

const formatter = new Intl.NumberFormat("en-IN");
const REFRESH_INTERVAL = 120000;

function formatCount(value) {
  return typeof value === "number" &&
    Number.isFinite(value)
    ? formatter.format(value)
    : "—";
}

function getResult(response) {
  if (response?.success === false) {
    throw new Error(
      response.message ||
      "Unable to load dashboard."
    );
  }

  return response?.data ?? response;
}

function BharatConnectDashboard({
  openTab,
  user,
}) {
  const isAdmin =
    String(user?.role || "")
      .trim()
      .toLowerCase() === "super_admin";

  const [scope, setScope] = useState("my_mailbox");
  const [days, setDays] = useState(30);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [refresh, setRefresh] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(null);

  const view =
    isAdmin && scope === "all_customers"
      ? "all_customers"
      : "my_mailbox";

  /* =======================================================
     DASHBOARD DATA

     Email statistics use the selected date range.
     Active follow-ups and account counts are current.
  ======================================================= */

  useEffect(() => {
    const controller = new AbortController();

    let active = true;
    let running = false;

    setData(null);
    setUpdatedAt(null);
    setLoading(true);
    setError("");

    const load = async () => {
      if (
        !active ||
        running ||
        document.hidden
      ) {
        return;
      }

      running = true;
      setLoading(true);

      try {
        const to = new Date();

        const from = new Date(
          to.getTime() -
            days * 24 * 60 * 60 * 1000
        );

        const result = getResult(
          await getBharatConnectDashboard(
            {
              view,
              from: from.toISOString(),
              to: to.toISOString(),
            },
            {
              signal: controller.signal,
            }
          )
        );

        if (active) {
          setData(result);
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
      load,
      REFRESH_INTERVAL
    );

    const visibilityChanged = () => {
      if (!document.hidden) {
        load();
      }
    };

    document.addEventListener(
      "visibilitychange",
      visibilityChanged
    );

    return () => {
      active = false;
      controller.abort();

      clearInterval(interval);

      document.removeEventListener(
        "visibilitychange",
        visibilityChanged
      );
    };
  }, [view, days, refresh]);

  const stats =
    data?.stats ??
    data?.summary ??
    data ??
    {};

  const connectedAccounts =
    Number(stats.connectedAccounts || 0);

  const historicalImportPending =
    connectedAccounts > 0 &&
    stats.initialImportCompleted === false;

  const incoming = stats.incomingCopies;

  const outgoing = stats.outgoingCopies;

  const hasDirectionData =
    typeof incoming === "number" &&
    typeof outgoing === "number";

  const directionalTotal =
    hasDirectionData ? incoming + outgoing : 0;

  const incomingShare =
    directionalTotal > 0
      ? (incoming / directionalTotal) * 100
      : 0;

  const cards = [
    {
      label: "Customers communicated",
      value: stats.customersCommunicated,
      icon: Building2,
      tone: "green",
      tab: "customers",
      detail: `Last ${days} days`,
    },
    {
      label: "Unique emails",
      value: stats.distinctMessages,
      icon: Mail,
      tone: "blue",
      tab: "mailbox",
      detail: `Last ${days} days`,
    },
    {
      label: "Pending follow-ups",
      value: stats.pendingFollowUps,
      icon: CalendarClock,
      tone: "amber",
      tab: "followups",
      detail: "Currently active",
    },
    {
      label: "Authorized accounts",
      value: stats.connectedAccounts,
      icon: Users,
      tone: "purple",
      tab: "accounts",
      detail: "Available in selected view",
    },
  ];

  return (
    <div className="bc-workspace bc-dashboard-v3">

      {/* DASHBOARD HEADER */}

      <header className="bc-v3-section-header">
        <div>
          <h2>Communication dashboard</h2>

          <p>
            Monitor customer communication and outstanding
            sales activities.
          </p>
        </div>

        <div className="bc-v3-header-actions">
          {isAdmin && (
            <select
              className="bc-v3-select"
              value={view}
              aria-label="Dashboard visibility"
              onChange={(event) =>
                setScope(event.target.value)
              }
            >
              <option value="my_mailbox">
                My mailbox
              </option>

              <option value="all_customers">
                All customers
              </option>
            </select>
          )}

          <select
            className="bc-v3-select"
            value={days}
            aria-label="Reporting date range"
            onChange={(event) =>
              setDays(Number(event.target.value))
            }
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 365 days</option>
          </select>

          <button
            type="button"
            className="bc-v3-icon-btn"
            aria-label="Refresh dashboard"
            title="Refresh dashboard"
            disabled={loading}
            onClick={() =>
              setRefresh((value) => value + 1)
            }
          >
            <RefreshCw
              size={18}
              className={
                loading ? "bc-v2-spin" : ""
              }
            />
          </button>
        </div>
      </header>

      {/* ERRORS AND SYNC STATUS */}

      {error && (
        <div className="bc-error" role="alert">
          <AlertCircle size={17} />
          {error}
        </div>
      )}

      {historicalImportPending && (
        <div className="bc-dash-sync-notice">
          <RefreshCw size={19} />

          <div>
            <strong>Historical synchronization is incomplete</strong>

            <p>
              Communication statistics may change as older emails
              are imported.
            </p>
          </div>

          {openTab && (
            <button
              type="button"
              onClick={() => openTab("accounts")}
            >
              View sync status
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      )}

      {/* PRIMARY KPI CARDS */}

      <div className="bc-dash-kpi-grid">
        {cards.map((card) => {
          const Icon = card.icon;

          return (
            <button
              type="button"
              className="bc-dash-kpi"
              key={card.label}
              disabled={!openTab}
              onClick={() => openTab?.(card.tab)}
            >
              <div className="bc-dash-kpi-top">
                <span
                  className={`bc-dash-icon ${card.tone}`}
                >
                  <Icon size={21} />
                </span>

                {openTab && (
                  <ArrowRight
                    className="bc-dash-card-arrow"
                    size={16}
                  />
                )}
              </div>

              <strong className="bc-dash-kpi-value">
                {loading && !data
                  ? "—"
                  : formatCount(card.value)}
              </strong>

              <span className="bc-dash-kpi-label">
                {card.label}
              </span>

              <small>{card.detail}</small>
            </button>
          );
        })}
      </div>

      {/* COMMUNICATION AND ATTENTION REQUIRED */}

      <div className="bc-dash-content-grid">

        <section className="bc-v3-panel">
          <div className="bc-v3-panel-heading">
            <div>
              <h3>Email activity</h3>
              <p>Last {days} days · mailbox copies</p>
            </div>

            <Mail size={20} />
          </div>

          <div className="bc-dash-direction">
            <div className="bc-dash-direction-item">
              <span className="bc-dash-icon green">
                <ArrowDownLeft size={20} />
              </span>

              <div>
                <small>Incoming</small>

                <strong>
                  {formatCount(incoming)}
                </strong>
              </div>
            </div>

            <div className="bc-dash-direction-item">
              <span className="bc-dash-icon blue">
                <ArrowUpRight size={20} />
              </span>

              <div>
                <small>Outgoing</small>

                <strong>
                  {formatCount(outgoing)}
                </strong>
              </div>
            </div>
          </div>

          {hasDirectionData && directionalTotal > 0 && (
            <div className="bc-dash-direction-chart">
              <div
                className="bc-dash-direction-bar"
                role="img"
                aria-label={`${incoming} incoming and ${outgoing} outgoing email copies`}
              >
                <span
                  className="incoming"
                  style={{ width: `${incomingShare}%` }}
                />

                <span
                  className="outgoing"
                  style={{ width: `${100 - incomingShare}%` }}
                />
              </div>

              <div className="bc-dash-chart-legend">
                <span>
                  <i className="incoming" />
                  Incoming
                </span>

                <span>
                  <i className="outgoing" />
                  Outgoing
                </span>
              </div>
            </div>
          )}

          <div className="bc-dash-metric-row">
            <span>Total mailbox copies</span>

            <strong>
              {formatCount(stats.mailboxCopies)}
            </strong>
          </div>

          <div className="bc-dash-metric-row">
            <span>Unread email copies</span>

            <strong>
              {formatCount(stats.unreadCopies)}
            </strong>
          </div>

          <div className="bc-dash-metric-row">
            <span>Deduplicated emails</span>

            <strong>
              {formatCount(stats.distinctMessages)}
            </strong>
          </div>

          <button
            type="button"
            className="bc-v3-link-btn"
            disabled={!openTab}
            onClick={() => openTab?.("mailbox")}
          >
            Open mailbox
            <ArrowRight size={15} />
          </button>
        </section>

        <section className="bc-v3-panel">
          <div className="bc-v3-panel-heading">
            <div>
              <h3>Attention required</h3>
              <p>Current outstanding communication</p>
            </div>

            <AlertCircle size={20} />
          </div>

          {[
            {
              label: "Overdue follow-ups",
              value: stats.overdueFollowUps,
              icon: Clock,
              tone: "red",
            },
            {
              label: "Pending reply tasks",
              value: stats.pendingReplyTasks,
              icon: Inbox,
              tone: "amber",
            },
            {
              label: "Active follow-ups",
              value: stats.pendingFollowUps,
              icon: CalendarClock,
              tone: "green",
            },
          ].map((item) => {
            const Icon = item.icon;

            return (
              <button
                type="button"
                key={item.label}
                className="bc-dash-attention-row"
                disabled={!openTab}
                onClick={() =>
                  openTab?.("followups")
                }
              >
                <span
                  className={`bc-dash-icon ${item.tone}`}
                >
                  <Icon size={20} />
                </span>

                <span>{item.label}</span>

                <strong>
                  {formatCount(item.value)}
                </strong>

                <ArrowRight size={15} />
              </button>
            );
          })}

          <div className="bc-dash-attention-note">
            <ShieldCheck size={17} />

            <span>
              Automatic reply tasks are based on synchronized
              communication. Review the original email before
              resolving a task.
            </span>
          </div>

          <button
            type="button"
            className="bc-v3-link-btn"
            disabled={!openTab}
            onClick={() => openTab?.("followups")}
          >
            Review follow-ups
            <ArrowRight size={15} />
          </button>
        </section>
      </div>

      {/* OPTIONAL BACKEND ACTIVITY DATA */}

      {Array.isArray(
        data?.recentActivity ?? stats.recentActivity
      ) && (
        <section className="bc-v3-panel">
          <div className="bc-v3-panel-heading">
            <h3>Recent customer activity</h3>
            <Clock size={19} />
          </div>

          {(data?.recentActivity ?? stats.recentActivity)
            .length === 0 ? (
              <p className="bc-muted">
                No recent activity available.
              </p>
            ) : (
              (data?.recentActivity ?? stats.recentActivity)
                .map((item, index) => (
                  <div
                    className="bc-dash-metric-row"
                    key={item._id ?? index}
                  >
                    <div>
                      <strong>
                        {item.customerName ||
                          item.subject ||
                          "Customer activity"}
                      </strong>

                      <p className="bc-muted">
                        {item.description ||
                          item.snippet ||
                          ""}
                      </p>
                    </div>
                  </div>
                ))
            )}
        </section>
      )}

      <footer className="bc-dash-footer">
        <Clock size={13} />

        {updatedAt
          ? `Updated ${updatedAt.toLocaleTimeString("en-IN", {
              hour: "2-digit",
              minute: "2-digit",
            })}`
          : "Awaiting dashboard data"}

        {loading && " · Refreshing"}
      </footer>

    </div>
  );
}

export default BharatConnectDashboard;