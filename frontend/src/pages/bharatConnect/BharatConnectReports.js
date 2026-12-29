
import React, { useCallback, useEffect, useState } from "react";

import {
  BarChart3,
  Users,
  Clock,
  RefreshCw,
} from "lucide-react";

import {
  getBharatConnectOverdueCustomers,
  getBharatConnectEmployeeReport,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

function BharatConnectReports({ user }) {
  const [tab, setTab] = useState("overdue");
  const [rows, setRows] = useState([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const isAdmin =
    String(user?.role || "").toLowerCase() === "super_admin";

  const load = useCallback(async () => {
    if (tab === "employees" && !isAdmin) return;

    setLoading(true);
    setError("");
    setRows([]);

    try {
      const params = {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      };

      const response = tab === "employees"
        ? await getBharatConnectEmployeeReport(params)
        : await getBharatConnectOverdueCustomers(params);

      const result = response?.data ?? response;

      const items = Array.isArray(result)
        ? result
        : result?.employees ??
          result?.customers ??
          result?.items ??
          result?.rows ??
          [];

      setRows(Array.isArray(items) ? items : []);
    } catch (err) {
      setError(getBharatConnectErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [tab, from, to, isAdmin]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="bc-workspace">

      <div className="bc-section-heading">
        <div>
          <span className="bc-eyebrow">MANAGEMENT INTELLIGENCE</span>
          <h2>Communication Reports</h2>
          <p>Monitor customer response and employee communication.</p>
        </div>

        <button
          type="button"
          className="bc-button bc-button-secondary"
          onClick={load}
          disabled={loading}
        >
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>

      {error && <div className="bc-error">{error}</div>}

      <section className="bc-panel">

        <div className="bc-toolbar">

          <button
            type="button"
            className={`bc-button ${
              tab === "overdue"
                ? "bc-button-primary"
                : "bc-button-secondary"
            }`}
            onClick={() => setTab("overdue")}
          >
            <Clock size={16} />
            Overdue Customers
          </button>

          {isAdmin && (
            <button
              type="button"
              className={`bc-button ${
                tab === "employees"
                  ? "bc-button-primary"
                  : "bc-button-secondary"
              }`}
              onClick={() => setTab("employees")}
            >
              <Users size={16} />
              Employee Report
            </button>
          )}

        </div>

        <div className="bc-toolbar bc-report-filters">

          <label>
            From
            <input
              type="date"
              className="bc-select"
              value={from}
              max={to || undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>

          <label>
            To
            <input
              type="date"
              className="bc-select"
              value={to}
              min={from || undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>

        </div>

        {loading && <p>Loading report...</p>}

        {!loading && rows.length === 0 && (
          <div className="bc-empty-state">
            <BarChart3 size={35} />
            <h3>No report data available</h3>
          </div>
        )}

        {!loading && rows.length > 0 && (
          <div className="bc-table-wrap">

            <table className="bc-table">
              <thead>
                {tab === "employees" ? (
                  <tr>
                    <th>Employee</th>
                    <th>Received</th>
                    <th>Sent</th>
                    <th>Pending Replies</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Customer</th>
                    <th>Last Communication</th>
                    <th>Overdue Days</th>
                    <th>Pending Follow-ups</th>
                  </tr>
                )}
              </thead>

              <tbody>

                {rows.map((item, index) => (
                  <tr key={item._id ?? index}>

                    {tab === "employees" ? (
                      <>
                        <td>
                          {item.employeeName ?? item.name ?? "—"}
                        </td>
                        <td>{item.receivedCount ?? "—"}</td>
                        <td>{item.sentCount ?? "—"}</td>
                        <td>{item.pendingReplies ?? "—"}</td>
                      </>
                    ) : (
                      <>
                        <td>
                          {item.customerName ?? item.name ?? "—"}
                        </td>
                        <td>
                          {item.lastCommunicationAt
                            ? new Date(
                                item.lastCommunicationAt
                              ).toLocaleString("en-IN")
                            : "—"}
                        </td>
                        <td>{item.overdueDays ?? "—"}</td>
                        <td>{item.pendingFollowUps ?? "—"}</td>
                      </>
                    )}

                  </tr>
                ))}

              </tbody>
            </table>

          </div>
        )}

      </section>
    </div>
  );
}

export default BharatConnectReports;
