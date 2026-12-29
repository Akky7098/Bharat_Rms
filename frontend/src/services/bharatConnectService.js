import axios from "axios";

/* =========================================================
   API CLIENT
========================================================= */

import { handleRmsAuthFailure } from "./axiosAuthInterceptor";

const bharatConnectClient = axios;
export const isLocalBharatConnect = process.env.NODE_ENV === "development";
const base = process.env.REACT_APP_BACKEND_URL || window.location.origin;
const api = `${base.replace(/\/+$/, "")}/api/bharat-connect`;
const endpoint = new URL(api, window.location.origin);
const invalidProductionUrl = process.env.NODE_ENV === "production" &&
  (endpoint.protocol !== "https:" || /^(localhost|127\.|\[::1\])/i.test(endpoint.hostname));
const BHARAT_CONNECT_API_URL = invalidProductionUrl
  ? "/api/bharat-connect"
  : endpoint.href.replace(/\/+$/, "");

const getToken = () => localStorage.getItem("token");
const authHeaders = () => ({
  Authorization: `Bearer ${getToken()}`,
});

/* =========================================================
   REQUEST HELPERS
========================================================= */

const get = async (
  path,
  params = {},
  options = {}
) => {
  const response =
    await bharatConnectClient.get(
      `${BHARAT_CONNECT_API_URL}${path}`,

      {
        ...options,

        headers:
          authHeaders(),

        params: {
          ...options.params,

          ...params,
        },
      }
    );

  return response.data;
};

const post = async (
  path,
  payload = {}
) => {
  const response =
    await bharatConnectClient.post(
      `${BHARAT_CONNECT_API_URL}${path}`,

      payload,

      {
        headers:
          authHeaders(),
      }
    );

  return response.data;
};

const patch = async (
  path,
  payload = {}
) => {
  const response =
    await bharatConnectClient.patch(
      `${BHARAT_CONNECT_API_URL}${path}`,

      payload,

      {
        headers:
          authHeaders(),
      }
    );

  return response.data;
};

const resourceId = value => {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(
      "A valid resource ID is required."
    );
  }

  return encodeURIComponent(
    value.trim()
  );
};

/* =========================================================
   REAL-TIME COMMUNICATION SUBSCRIPTION

   Fetch streaming allows use of the existing bearer token.
   Tokens are never placed in URL parameters.
========================================================= */

export function subscribeBharatConnectLive({
  view = "my_mailbox",

  onChange,

  onStatus,
} = {}) {

  let stopped = false;

  let controller = null;

  let retryTimer = null;

  let failures = 0;

  function status(value) {
    if (!stopped) {
      try {
        onStatus?.(value);
      } catch {
        // Consumer rendering errors must not
        // terminate the stream.
      }
    }
  }

  function notify(event) {
    if (stopped) return;

    try {
      Promise.resolve(
        onChange?.({
          event,
          view,
        })
      ).catch(() => {});

    } catch {
      // Existing request error handling remains responsible
      // for failures while refreshing the UI.
    }
  }

  function scheduleReconnect() {
    if (stopped) return;

    clearTimeout(retryTimer);

    const delay =
      Math.min(
        30000,

        1000 *
          2 ** Math.min(
            failures,
            5
          )
      );

    retryTimer = setTimeout(
      connect,

      delay
    );
  }

  async function connect() {
    if (stopped) return;

    const token = getToken();

    if (!token) {
      status(
        "authentication_required"
      );

      return;
    }

    controller =
      new AbortController();

    let reader;

    let reconnect = true;

    status("connecting");

    try {
      const query =
        new URLSearchParams({
          view,
        });

      const response =
        await fetch(
          `${BHARAT_CONNECT_API_URL}/live?${query}`,

          {
            method: "GET",

            headers: {
              Authorization:
                `Bearer ${token}`,

              Accept:
                "text/event-stream",
            },

            cache: "no-store",

            signal:
              controller.signal,
          }
        );

      if (
        response.status === 401 ||
        response.status === 403
      ) {
        reconnect = false;
        const data = await response.json().catch(() => ({}));
        if (token === getToken()) handleRmsAuthFailure(response.status, data);

        status(
          "authentication_required"
        );

        return;
      }

      if (
        !response.ok ||

        !response.body ||

        !response.headers
          .get("content-type")
          ?.includes(
            "text/event-stream"
          )
      ) {
        throw new Error(
          "LIVE_CONNECTION_UNAVAILABLE"
        );
      }

      reader =
        response.body.getReader();

      const decoder =
        new TextDecoder();

      let buffer = "";

      while (!stopped) {
        const {
          done,
          value,
        } = await reader.read();

        if (done) break;

        buffer += decoder.decode(
          value,

          {
            stream: true,
          }
        );

        if (buffer.length > 64 * 1024) {
          throw new Error(
            "LIVE_EVENT_BUFFER_TOO_LARGE"
          );
        }

        let boundary;

        while (
          (boundary = buffer.indexOf("\n\n")) !== -1
        ) {
          const block =
            buffer.slice(
              0,
              boundary
            );

          buffer =
            buffer.slice(
              boundary + 2
            );

          const event = block
            .split("\n")
            .find(
              line =>
                line.startsWith("event:")
            )
            ?.slice(6)
            .trim();

          if (event === "ready") {
            failures = 0;

            status("connected");

            notify("ready");
          }

          if (event === "change") {
            notify("change");
          }
        }
      }

      if (!stopped) {
        status("reconnecting");
      }

    } catch (error) {
      if (
        !stopped &&
        error.name !== "AbortError"
      ) {
        failures++;

        status("reconnecting");
      }

    } finally {
      if (reader) {
        try {
          await reader.cancel();
        } catch {
          // Stream already closed.
        }

        reader.releaseLock();
      }

      if (
        reconnect &&
        !stopped
      ) {
        scheduleReconnect();
      }
    }
  }

  connect();

  return function unsubscribe() {
    stopped = true;

    clearTimeout(retryTimer);

    controller?.abort();
  };
}

/* =========================================================
   MODULE HEALTH
========================================================= */

export const getBharatConnectHealth =
  async () =>
    get("/health");

/* =========================================================
   GMAIL ACCOUNTS
========================================================= */

export const getBharatConnectAccounts =
  async (params = {}, options = {}) =>
    get("/accounts", params, options);

export const startBharatConnectOAuth =
  async (payload = {}) =>
    post("/accounts/oauth/start", payload);

export const completeBharatConnectOAuth =
  async payload =>
    post("/accounts/oauth/complete", payload);

export const approveBharatConnectAccount =
  async (accountId, payload = {}) =>
    post(
      `/accounts/${resourceId(accountId)}/approve`,
      payload
    );

export const disconnectBharatConnectAccount =
  async (accountId, payload = {}) =>
    post(
      `/accounts/${resourceId(accountId)}/disconnect`,
      payload
    );

export const setBharatConnectSyncPaused =
  async (accountId, paused) => {
    if (typeof paused !== "boolean") {
      throw new Error(
        "Sync pause status must be a boolean."
      );
    }

    return post(
      `/accounts/${resourceId(accountId)}/sync`,
      { paused }
    );
  };

/* =========================================================
   CUSTOMER MASTER
========================================================= */

export const getBharatConnectCustomers =
  async (params = {}, options = {}) =>
    get("/customers", params, options);

export const createBharatConnectCustomer =
  async payload =>
    post("/customers", payload);

export const getBharatConnectActiveConversations =
  async (params = {}, options = {}) =>
    get(
      "/customers/conversations",
      params,
      options
    );

export const getBharatConnectUnknownContacts =
  async (params = {}, options = {}) =>
    get(
      "/customers/unknown-contacts",
      params,
      options
    );

/* =========================================================
   ERP CUSTOMER IMPORT
========================================================= */

export const importBharatConnectCustomers =
  async (payload = {}) =>
    post("/customers/import", payload);

export const rematchBharatConnectCustomers =
  async (payload = {}) =>
    post("/customers/rematch", payload);

export const getBharatConnectErpReviews =
  async (params = {}, options = {}) =>
    get(
      "/customers/erp-reviews",
      params,
      options
    );

/* =========================================================
   CUSTOMER TIMELINE
========================================================= */

export const getBharatConnectCustomerTimeline =
  async (
    customerId,
    params = {},
    options = {}
  ) =>
    get(
      `/customers/${resourceId(customerId)}/timeline`,
      params,
      options
    );

/* =========================================================
   CUSTOMER CONTACTS
========================================================= */

export const getBharatConnectCustomerContacts =
  async (
    customerId,
    params = {},
    options = {}
  ) =>
    get(
      `/customers/${resourceId(customerId)}/contacts`,
      params,
      options
    );

export const addBharatConnectCustomerContact =
  async (customerId, payload) =>
    post(
      `/customers/${resourceId(customerId)}/contacts`,
      payload
    );

export const verifyBharatConnectCustomerContact =
  async (contactId, payload = {}) =>
    post(
      `/contacts/${resourceId(contactId)}/verify`,
      payload
    );

export const verifyBharatConnectCustomerDomain =
  async (customerId, payload) =>
    post(
      `/customers/${resourceId(customerId)}/domains/verify`,
      payload
    );

/* =========================================================
   CUSTOMER MAPPING
========================================================= */

export const submitBharatConnectMessageForReview =
  async (mailboxId, payload = {}) =>
    post(
      `/messages/${resourceId(mailboxId)}/submit-for-review`,
      payload
    );

export const confirmBharatConnectCustomerMapping =
  async (mailboxId, payload = {}) =>
    post(
      `/messages/${resourceId(mailboxId)}/customer-mapping`,
      payload
    );

/* =========================================================
   MAILBOX
========================================================= */

export const getBharatConnectMailbox =
  async (params = {}, options = {}) =>
    get("/mailbox", params, options);

export const getBharatConnectCommunicationQueue =
  async (params = {}, options = {}) =>
    get(
      "/mailbox/queue",
      params,
      options
    );

/* =========================================================
   EMAIL DETAILS
========================================================= */

export const getBharatConnectMessage =
  async (mailboxId, options = {}) => {
    const {
      view,
      params = {},
      ...requestOptions
    } = options;

    return get(
      `/messages/${resourceId(mailboxId)}`,

      {
        ...params,

        ...(view
          ? { view }
          : {}),
      },

      requestOptions
    );
  };

export const getBharatConnectThread =
  async (
    threadId,
    params = {},
    options = {}
  ) =>
    get(
      `/threads/${resourceId(threadId)}/conversation`,
      params,
      options
    );

/* =========================================================
   SEND / REPLY / FORWARD
========================================================= */

export const sendBharatConnectEmail =
  async (accountId, payload) => {
    const isMultipart =
      typeof FormData !== "undefined" &&
      payload instanceof FormData;

    const response =
      await bharatConnectClient.post(
        `${BHARAT_CONNECT_API_URL}/accounts/${resourceId(accountId)}/send`,

        payload,

        {
          headers: {
            ...authHeaders(),

            ...(!isMultipart
              ? {
                  "Content-Type":
                    "application/json",
                }
              : {}),
          },
        }
      );

    return response.data;
  };

/* =========================================================
   OUTBOX
========================================================= */

export const getBharatConnectOutboxStatus =
  async (operationId, options = {}) =>
    get(
      `/outbox/${resourceId(operationId)}`,

      {},

      options
    );

export const reconcileBharatConnectOutbox =
  async (operationId, payload = {}) =>
    post(
      `/outbox/${resourceId(operationId)}/reconcile`,

      payload
    );

/* =========================================================
   PRIVATE ATTACHMENT DOWNLOAD
========================================================= */

export const downloadBharatConnectAttachment =
  async (
    attachmentId,
    filename = "attachment",
    options = {}
  ) => {

    const {
      view,
      params = {},
      ...requestOptions
    } = options;

    const response =
      await bharatConnectClient.get(
        `${BHARAT_CONNECT_API_URL}/attachments/${resourceId(attachmentId)}/download`,

        {
          ...requestOptions,

          headers:
            authHeaders(),

          params: {
            ...params,

            ...(view
              ? { view }
              : {}),
          },

          responseType:
            "blob",
        }
      );

    const blobUrl =
      window.URL.createObjectURL(
        response.data
      );

    const link =
      document.createElement("a");

    link.href =
      blobUrl;

    link.download =
      String(filename || "attachment")
        .replace(/[\\/:*?"<>|]/g, "_");

    try {
      document.body.appendChild(
        link
      );

      link.click();

    } finally {
      link.remove();

      setTimeout(() => {
        window.URL.revokeObjectURL(
          blobUrl
        );
      }, 1000);
    }
  };

/* =========================================================
   DASHBOARD
========================================================= */

export const getBharatConnectDashboard =
  async (params = {}, options = {}) =>
    get(
      "/dashboard",
      params,
      options
    );

/* =========================================================
   FOLLOW-UPS
========================================================= */

export const getBharatConnectFollowUps =
  async (params = {}, options = {}) =>
    get(
      "/follow-ups",
      params,
      options
    );

export const createBharatConnectFollowUp =
  async payload =>
    post(
      "/follow-ups",
      payload
    );

export const completeBharatConnectFollowUp =
  async (followUpId, payload = {}) =>
    patch(
      `/follow-ups/${resourceId(followUpId)}/complete`,

      payload
    );

/* =========================================================
   REPORTS
========================================================= */

export const getBharatConnectOverdueCustomers =
  async (params = {}, options = {}) =>
    get(
      "/reports/overdue-customers",
      params,
      options
    );

export const getBharatConnectEmployeeReport =
  async (params = {}, options = {}) =>
    get(
      "/reports/employees",
      params,
      options
    );

/* =========================================================
   REQUEST CANCELLATION
========================================================= */

export const isBharatConnectRequestCancelled =
  error =>
    axios.isCancel(error) ||

    error?.code === "ERR_CANCELED" ||

    error?.name === "AbortError";

/* =========================================================
   ERROR HANDLING
========================================================= */

export const getBharatConnectErrorMessage =
  error => {
    const status =
      error?.response?.status;

    const data =
      error?.response?.data;

    if (
      isBharatConnectRequestCancelled(
        error
      )
    ) {
      return "Request cancelled.";
    }

    if (
      data?.code ===
      "BHARAT_CONNECT_DISABLED"
    ) {
      return "Bharat Connect is currently disabled.";
    }

    if (
      data?.code ===
      "SECURE_SESSION_REQUIRED"
    ) {
      return "Bharat Connect requires a secure RMS session.";
    }

    if (
      data?.code ===
      "SECURE_AUTH_REQUIRED"
    ) {
      return "Bharat Connect secure authentication is not configured.";
    }

    if (status === 401) {
      return "Bharat Connect could not authenticate your RMS session.";
    }

    if (status === 403) {
      return "You do not have permission to perform this action.";
    }

    if (status === 429) {
      return "Too many requests. Please try again shortly.";
    }

    if (
      data?.code ===
      "BHARAT_CONNECT_BUSY"
    ) {
      return "Bharat Connect is busy. Please try again shortly.";
    }

    if (status === 413) {
      return "The uploaded files exceed the permitted size.";
    }

    if (status >= 500) {
      return "Bharat Connect is temporarily unavailable.";
    }

    if (
      typeof data?.message ===
      "string"
    ) {
      return data.message;
    }

    return (
      error?.message ||
      "Something went wrong. Please try again."
    );
  };

  /* =========================================================
   BHARAT CONNECT - CUSTOMER CHAT COMPOSER
========================================================= */

export const getBharatConnectChatComposerContext =
  async (
    customerId,
    params = {},
    options = {}
  ) =>
    get(
      `/customers/${resourceId(customerId)}/composer-context`,

      params,

      options
    );

/* =========================================================
   SEND CUSTOMER CHAT MESSAGE

   Without attachments: JSON.

   With attachments: multipart FormData.

   Reuse the existing authentication mechanism.
========================================================= */

export const sendBharatConnectChatMessage =
  async (
    customerId,
    accountId,
    payload,
    files = [],
    view = "my_mailbox"
  ) => {
    let requestBody = payload;

    if (files.length) {
      requestBody = new FormData();

      requestBody.append(
        "operation",
        "new"
      );

      requestBody.append(
        "to",
        JSON.stringify(payload.to)
      );

      requestBody.append(
        "cc",
        JSON.stringify(payload.cc)
      );

      requestBody.append(
        "subject",
        payload.subject
      );

      requestBody.append(
        "text",
        payload.text
      );

      requestBody.append(
        "idempotencyKey",
        payload.idempotencyKey
      );

      files.forEach(file => {
        requestBody.append(
          "attachments",
          file,
          file.name
        );
      });
    }

    const response =
      await bharatConnectClient.post(
        `${BHARAT_CONNECT_API_URL}/customers/${resourceId(customerId)}/accounts/${resourceId(accountId)}/chat-send`,

        requestBody,

        {
          params: {
            view,
          },

          headers:
            authHeaders(),
        }
      );

    return response.data;
  };