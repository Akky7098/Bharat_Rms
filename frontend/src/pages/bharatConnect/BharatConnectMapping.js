
import React, { useCallback, useEffect, useState } from "react";

import {
  GitMerge,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import {
  getBharatConnectMailbox,
  getBharatConnectCustomers,
  confirmBharatConnectCustomerMapping,
  rematchBharatConnectCustomers,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

function BharatConnectMapping({
  user,
  writeEnabled = false,
}) {
  const [messages, setMessages] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [selection, setSelection] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isAdmin =
    String(user?.role || "").toLowerCase() === "super_admin";

  const load = useCallback(async () => {
    if (!isAdmin) return;

    setLoading(true);
    setError("");

    try {
      const [mailResponse, customerResponse] = await Promise.all([
        getBharatConnectMailbox({
          mappingStatus: "unmapped",
          page: 1,
          limit: 50,
        }),

        getBharatConnectCustomers({
          page: 1,
          limit: 100,
        }),
      ]);

      const mail = mailResponse?.data ?? mailResponse;
      const customer = customerResponse?.data ?? customerResponse;

      const rows = Array.isArray(mail)
        ? mail
        : mail?.messages ?? mail?.items ?? [];

      // Do not assume that the backend honored the filter.
      setMessages(
        rows.filter((item) =>
          ["unmapped", "pending_review", "review_required"].includes(
            String(item.mappingStatus ?? "").toLowerCase()
          )
        )
      );

      setCustomers(
        Array.isArray(customer)
          ? customer
          : customer?.customers ?? customer?.items ?? []
      );
    } catch (err) {
      setError(getBharatConnectErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    load();
  }, [load]);

  const mapCustomer = async (message) => {
    const id = message.mailboxId ?? message._id ?? message.id;
    const customerId = selection[id];

    if (!writeEnabled || !isAdmin || !customerId || busy) return;

    if (!window.confirm("Confirm this customer association?")) return;

    setBusy(true);
    setError("");

    try {
      const response = await confirmBharatConnectCustomerMapping(
        id,
        { customerId }
      );

      if (response?.success === false) {
        throw new Error(response.message);
      }

      await load();
    } catch (err) {
      setError(getBharatConnectErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const rematch = async () => {
    if (!writeEnabled || !isAdmin || busy) return;

    if (!window.confirm("Run customer rematching?")) return;

    setBusy(true);

    try {
      const response = await rematchBharatConnectCustomers();

      if (response?.success === false) {
        throw new Error(response.message);
      }

      await load();
    } catch (err) {
      setError(getBharatConnectErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!isAdmin) {
    return (
      <section className="bc-panel bc-empty-state">
        <ShieldCheck size={34} />
        <h3>Restricted workspace</h3>
        <p>Administrator permission is required.</p>
      </section>
    );
  }

  return (
    <div className="bc-workspace">

      <div className="bc-section-heading">
        <div>
          <span className="bc-eyebrow">CUSTOMER IDENTITY</span>
          <h2>Customer Mapping</h2>
          <p>Review and verify unknown customer email associations.</p>
        </div>

        <div className="bc-toolbar">
          <button
            type="button"
            className="bc-button bc-button-secondary"
            onClick={load}
          >
            <RefreshCw size={16} />
          </button>

          <button
            type="button"
            className="bc-button bc-button-primary"
            onClick={rematch}
            disabled={!writeEnabled || busy}
          >
            <GitMerge size={16} />
            Run Rematching
          </button>
        </div>
      </div>

      {error && <div className="bc-error">{error}</div>}

      <section className="bc-panel">

        {loading && <p>Loading review queue...</p>}

        {!loading && messages.length === 0 && (
          <div className="bc-empty-state">
            <GitMerge size={35} />
            <h3>No verified review items available</h3>
          </div>
        )}

        {messages.map((message) => {
          const id = message.mailboxId ?? message._id ?? message.id;

          return (
            <article className="bc-list-row" key={id}>

              <strong>{message.subject ?? "(No subject)"}</strong>

              <p>
                {typeof message.from === "string"
                  ? message.from
                  : message.from?.email ?? message.senderEmail ?? ""}
              </p>

              <p>{message.snippet ?? ""}</p>

              <div className="bc-toolbar">

                <select
                  className="bc-select bc-grow"
                  value={selection[id] ?? ""}
                  onChange={(event) =>
                    setSelection((previous) => ({
                      ...previous,
                      [id]: event.target.value,
                    }))
                  }
                >
                  <option value="">Select verified customer</option>

                  {customers.map((customer) => (
                    <option
                      key={customer._id ?? customer.id}
                      value={customer._id ?? customer.id}
                    >
                      {customer.name ??
                        customer.customerName ??
                        customer.companyName}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  className="bc-button bc-button-primary"
                  disabled={!writeEnabled || !selection[id] || busy}
                  onClick={() => mapCustomer(message)}
                >
                  Confirm Mapping
                </button>

              </div>
            </article>
          );
        })}

      </section>
    </div>
  );
}

export default BharatConnectMapping;
