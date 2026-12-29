import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  X,
  Send,
  Paperclip,
  RefreshCw,
  FileText,
  Mail,
  Reply,
  Forward,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Clock,
} from "lucide-react";

import {
  getBharatConnectAccounts,
  sendBharatConnectEmail,
  getBharatConnectOutboxStatus,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

const MAX_FILES = 10;
const MAX_OUTGOING_BYTES = 5 * 1024 * 1024;
const MAX_BODY_BYTES = 512 * 1024;
const MAX_RECIPIENTS = 50;
const STATUS_INTERVAL = 5000;

function getResult(response) {
  if (response?.success === false) {
    throw new Error(response.message || "Operation failed.");
  }

  return response?.data ?? response;
}

function getEmail(person) {
  return String(
    typeof person === "string"
      ? person
      : person?.email ??
        person?.emailAddress ??
        person?.address ??
        ""
  )
    .trim()
    .toLowerCase();
}

function accountEmail(account) {
  return (
    account?.emailAddress ||
    account?.email ||
    account?.gmailEmail ||
    ""
  );
}

function accountOwnerId(account) {
  return String(
    account?.userId?._id ??
    account?.userId ??
    ""
  );
}

function getAccountId(account) {
  return String(
    account?._id ??
    account?.id ??
    ""
  );
}

function splitEmails(value) {
  return [
    ...new Set(
      String(value || "")
        .split(/[,;\n]/)
        .map((email) =>
          email.trim().toLowerCase()
        )
        .filter(Boolean)
    ),
  ];
}

function validEmail(value) {
  return (
    value.length <= 320 &&
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)
  );
}

function getInitialRecipients(message, mode) {
  if (mode !== "reply") {
    return "";
  }

  if (message.direction === "outgoing") {
    const sender = getEmail(message.from);

    return [
      ...new Set(
        (Array.isArray(message.to) ? message.to : [])
          .map(getEmail)
          .filter(
            (email) =>
              email &&
              email !== sender
          )
      ),
    ].join(", ");
  }

  if (
    Array.isArray(message.replyTo) &&
    message.replyTo.length
  ) {
    return message.replyTo
      .map(getEmail)
      .filter(Boolean)
      .join(", ");
  }

  return (
    getEmail(message.from) ||
    message.senderEmail ||
    ""
  );
}

function getInitialSubject(message, mode) {
  const original = String(message.subject || "");

  if (mode === "reply") {
    /*
      Existing backend preserves the original subject
      when composing a threaded Gmail reply.
    */

    return original;
  }

  if (mode === "forward") {
    return /^fwd?:\s*/i.test(original)
      ? original
      : `Fwd: ${original}`;
  }

  return "";
}

function createRequestId() {
  if (
    typeof window.crypto?.randomUUID === "function"
  ) {
    return window.crypto.randomUUID();
  }

  const bytes = new Uint8Array(24);

  window.crypto.getRandomValues(bytes);

  return Array.from(bytes)
    .map((value) =>
      value.toString(16).padStart(2, "0")
    )
    .join("");
}

function formatFileSize(value) {
  const bytes = Number(value || 0);

  if (bytes < 1024) return `${bytes} B`;

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function textBytes(value) {
  return new TextEncoder().encode(
    String(value || "")
  ).length;
}

const STATUS_LABELS = {
  queued: "Email queued",
  sending: "Sending email",
  sent: "Email sent successfully",
  failed: "Email sending failed",
  unknown: "Delivery status requires verification",
  cancelled: "Email operation cancelled",
  canceled: "Email operation cancelled",
};

/* =========================================================
   COMPOSE CUSTOMER EMAIL

   Sending remains disabled unless explicitly enabled
   by the existing parent component and backend.
========================================================= */

function BharatConnectCompose({
  initial = {},
  user = null,
  onClose,
  writeEnabled = false,
}) {
  const message = initial.message ?? {};

  const mode = ["reply", "forward"].includes(initial.mode)
    ? initial.mode
    : "compose";

  const operation =
    mode === "compose"
      ? "new"
      : mode;

  const originalAccountId = String(
    message.accountId || ""
  );

  const ownerId = String(
    user?._id ??
    user?.id ??
    ""
  );

  const [accounts, setAccounts] = useState([]);
  const [accountsLoading, setAccountsLoading] =
    useState(true);

  const [accountId, setAccountId] = useState("");

  const [to, setTo] = useState(() =>
    getInitialRecipients(message, mode)
  );

  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");

  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);

  const [subject, setSubject] = useState(() =>
    getInitialSubject(message, mode)
  );

  /*
    Forwarded content is appended by emailComposerService.
    Do not duplicate the original body on the frontend.
  */

  const [body, setBody] = useState("");

  const [files, setFiles] = useState([]);

  const [sending, setSending] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const [operationId, setOperationId] = useState("");
  const [status, setStatus] = useState("");

  const [statusChecking, setStatusChecking] =
    useState(false);

  const [statusError, setStatusError] = useState("");
  const [error, setError] = useState("");

  const [uncertain, setUncertain] = useState(false);
  const [requestId, setRequestId] = useState("");

  const submissionLock = useRef(false);
  const statusLock = useRef(false);

  const frozenSubmissionRef = useRef(null);

  const mountedRef = useRef(true);
  const dialogRef = useRef(null);
  const fileInputRef = useRef(null);

  const sender = accounts.find(
    (account) =>
      getAccountId(account) === accountId
  );

  const senderAllowed = Boolean(
    sender &&
    ownerId &&
    accountOwnerId(sender) === ownerId &&
    sender.businessUseApproved === true &&
    sender.connectionStatus === "connected" &&
    sender.sendEnabled === true &&
    (
      operation === "new" ||
      accountId === originalAccountId
    )
  );

  const canSend =
    writeEnabled &&
    senderAllowed;

  const formLocked =
    sending ||
    submitted ||
    uncertain;

  const attachmentBytes = files.reduce(
    (total, file) => total + file.size,
    0
  );

  const TitleIcon =
    mode === "reply"
      ? Reply
      : mode === "forward"
      ? Forward
      : Mail;

  const title =
    mode === "reply"
      ? "Reply to email"
      : mode === "forward"
      ? "Forward email"
      : "New email";

  /* =======================================================
     COMPONENT LIFECYCLE
  ======================================================= */

  useEffect(() => {
    mountedRef.current = true;

    const previouslyFocused =
      document.activeElement;

    dialogRef.current?.focus();

    return () => {
      mountedRef.current = false;

      if (
        previouslyFocused &&
        typeof previouslyFocused.focus === "function" &&
        document.contains(previouslyFocused)
      ) {
        previouslyFocused.focus();
      }
    };
  }, []);

  /* =======================================================
     LOAD OWN AUTHORIZED GMAIL ACCOUNTS

     Super Admin may read consolidated communication.
     That does not grant permission to send from another
     employee's Gmail account.
  ======================================================= */

  useEffect(() => {
    let active = true;

    const controller = new AbortController();

    setAccountsLoading(true);
    setError("");

    const load = async () => {
      try {
        const result = getResult(
          await getBharatConnectAccounts(
            {},
            {
              signal: controller.signal,
            }
          )
        );

        if (!active) return;

        const rows = Array.isArray(result)
          ? result
          : result?.accounts ?? result?.items ?? [];

        const ownAccounts = rows.filter(
          (account) =>
            ownerId &&
            accountOwnerId(account) === ownerId &&
            account.businessUseApproved === true &&
            account.connectionStatus === "connected"
        );

        const available =
          operation === "new"
            ? ownAccounts
            : ownAccounts.filter(
                (account) =>
                  getAccountId(account) === originalAccountId
              );

        setAccounts(available);

        if (
          operation !== "new" &&
          available.length === 1
        ) {
          setAccountId(
            getAccountId(available[0])
          );
        } else if (available.length === 1) {
          setAccountId(
            getAccountId(available[0])
          );
        } else {
          const enabled = available.filter(
            (account) => account.sendEnabled === true
          );

          setAccountId(
            enabled.length === 1
              ? getAccountId(enabled[0])
              : ""
          );
        }
      } catch (err) {
        if (active && !controller.signal.aborted) {
          setError(getBharatConnectErrorMessage(err));
        }
      } finally {
        if (active) {
          setAccountsLoading(false);
        }
      }
    };

    load();

    return () => {
      active = false;
      controller.abort();
    };
  }, [ownerId, operation, originalAccountId]);

  /* =======================================================
     ATTACHMENT MANAGEMENT

     Validate the same file limits used by the backend.
  ======================================================= */

  const addFiles = (event) => {
    if (formLocked) return;

    const incoming = Array.from(
      event.target.files || []
    );

    event.target.value = "";

    if (!incoming.length) return;

    setError("");

    const combined = [...files];

    for (const file of incoming) {
      const duplicate = combined.some(
        (existing) =>
          existing.name === file.name &&
          existing.size === file.size &&
          existing.lastModified === file.lastModified
      );

      if (!duplicate) {
        combined.push(file);
      }
    }

    if (combined.length > MAX_FILES) {
      setError("Maximum 10 attachments are supported.");
      return;
    }

    const total = combined.reduce(
      (sum, file) => sum + file.size,
      0
    );

    if (
      total + textBytes(body) >
      MAX_OUTGOING_BYTES
    ) {
      setError(
        "Email body and attachments must be within 5 MB."
      );

      return;
    }

    setFiles(combined);
  };

  const removeFile = (index) => {
    if (formLocked) return;

    setFiles((current) =>
      current.filter(
        (_, position) => position !== index
      )
    );
  };

  /* =======================================================
     CREATE IMMUTABLE SEND REQUEST

     Exact backend controller fields:
     operation, text, idempotencyKey.
  ======================================================= */

  const prepareSubmission = () => {
    if (!canSend) {
      throw new Error(
        "This Gmail account is not enabled for sending."
      );
    }

    const senderAddress =
      accountEmail(sender).toLowerCase();

    const recipients = splitEmails(to);

    const ccRecipients = splitEmails(cc).filter(
      (email) => !recipients.includes(email)
    );

    const bccRecipients = splitEmails(bcc).filter(
      (email) =>
        !recipients.includes(email) &&
        !ccRecipients.includes(email)
    );

    const allRecipients = [
      ...recipients,
      ...ccRecipients,
      ...bccRecipients,
    ];

    if (!allRecipients.length) {
      throw new Error(
        "Enter at least one recipient."
      );
    }

    if (allRecipients.length > MAX_RECIPIENTS) {
      throw new Error(
        "Maximum 50 recipients are supported."
      );
    }

    if (
      allRecipients.some(
        (email) => !validEmail(email)
      )
    ) {
      throw new Error(
        "One or more email addresses are invalid."
      );
    }

    if (
      mode === "reply" &&
      recipients.includes(senderAddress)
    ) {
      throw new Error(
        "Remove your own Gmail account from the reply recipients."
      );
    }

    if (
      mode === "compose" &&
      !subject.trim()
    ) {
      throw new Error("An email subject is required.");
    }

    if (
      subject.length > 4000 ||
      /[\r\n]/.test(subject)
    ) {
      throw new Error("Invalid email subject.");
    }

    if (textBytes(body) > MAX_BODY_BYTES) {
      throw new Error(
        "Email body exceeds the 512 KB limit."
      );
    }

    if (
      !body.trim() &&
      !files.length &&
      mode === "compose"
    ) {
      throw new Error(
        "Enter a message or attach a file."
      );
    }

    if (
      files.length > MAX_FILES ||
      textBytes(body) + attachmentBytes >
        MAX_OUTGOING_BYTES
    ) {
      throw new Error(
        "Email and attachments exceed the configured limits."
      );
    }

    const originalMailboxId =
      message.mailboxId ??
      message._id ??
      message.id;

    if (
      operation !== "new" &&
      !originalMailboxId
    ) {
      throw new Error(
        "Original email reference is unavailable."
      );
    }

    const idempotencyKey = createRequestId();

    const payload = {
      operation,
      idempotencyKey,

      to: recipients,
      cc: ccRecipients,
      bcc: bccRecipients,

      subject: subject.trim(),
      text: body,

      ...(operation !== "new"
        ? {
            mailboxId: String(originalMailboxId),
          }
        : {}),
    };

    return {
      accountId,
      idempotencyKey,
      payload,
      files: [...files],
    };
  };

  /* =======================================================
     BUILD JSON OR MULTIPART REQUEST
  ======================================================= */

  const buildRequest = (submission) => {
    if (!submission.files.length) {
      return submission.payload;
    }

    const formData = new FormData();

    Object.entries(submission.payload).forEach(
      ([key, value]) => {
        formData.append(
          key,
          Array.isArray(value)
            ? JSON.stringify(value)
            : String(value)
        );
      }
    );

    submission.files.forEach((file) => {
      formData.append(
        "attachments",
        file,
        file.name
      );
    });

    return formData;
  };

  /* =======================================================
     SUBMIT EMAIL TO OUTBOX

     Each submission retains its idempotency key.
     A retry must use the same unchanged request.
  ======================================================= */

  const submitRequest = async (submission) => {
    if (
      !writeEnabled ||
      submissionLock.current
    ) {
      return;
    }

    submissionLock.current = true;

    setSending(true);
    setError("");
    setStatusError("");

    try {
      const response = await sendBharatConnectEmail(
        submission.accountId,
        buildRequest(submission)
      );

      const result = getResult(response);

      const id = String(
        result?._id ??
        result?.operationId ??
        result?.id ??
        ""
      );

      if (!id) {
        throw new Error(
          "Outbox operation ID was not returned."
        );
      }

      if (!mountedRef.current) return;

      setOperationId(id);

      setStatus(
        String(result?.status || "queued")
          .toLowerCase()
      );

      setSubmitted(true);
      setUncertain(false);

      frozenSubmissionRef.current = null;
    } catch (err) {
      if (!mountedRef.current) return;

      /*
        The server may have accepted the request even
        if the HTTP response was interrupted.

        Never generate a new request ID automatically.
      */

      setUncertain(true);

      setError(
        `${getBharatConnectErrorMessage(err)} ` +
        "Submission could not be confirmed. Verify or retry this exact request; do not create a second email."
      );
    } finally {
      submissionLock.current = false;

      if (mountedRef.current) {
        setSending(false);
      }
    }
  };

  const sendEmail = async (event) => {
    event.preventDefault();

    if (
      !canSend ||
      formLocked ||
      submissionLock.current
    ) {
      return;
    }

    setError("");

    let submission;

    try {
      submission = prepareSubmission();
    } catch (err) {
      setError(err.message);
      return;
    }

    const recipients = [
      ...submission.payload.to,
      ...submission.payload.cc,
      ...submission.payload.bcc,
    ];

    const confirmed = window.confirm(
      `Send this email from ${accountEmail(sender)}?\n\n` +
        `Recipients: ${recipients.join(", ")}\n\n` +
        "The email will be submitted to the outbox."
    );

    if (!confirmed) return;

    frozenSubmissionRef.current = submission;

    setRequestId(submission.idempotencyKey);

    await submitRequest(submission);
  };

  /* =======================================================
     SAFE RETRY

     Same account, content, files and idempotency key.
     Never a fresh email submission.
  ======================================================= */

  const retrySameSubmission = async () => {
    if (
      !writeEnabled ||
      !senderAllowed ||
      !uncertain ||
      submissionLock.current ||
      !frozenSubmissionRef.current
    ) {
      return;
    }

    if (
      !window.confirm(
        "Retry the exact same outbox request using its existing request ID?"
      )
    ) {
      return;
    }

    await submitRequest(
      frozenSubmissionRef.current
    );
  };

  /* =======================================================
     OUTBOX STATUS
  ======================================================= */

  const checkStatus = useCallback(async () => {
    if (
      !operationId ||
      statusLock.current
    ) {
      return;
    }

    statusLock.current = true;

    setStatusChecking(true);
    setStatusError("");

    try {
      const result = getResult(
        await getBharatConnectOutboxStatus(
          operationId
        )
      );

      if (!mountedRef.current) return;

      if (result?.status) {
        setStatus(
          String(result.status).toLowerCase()
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        setStatusError(
          getBharatConnectErrorMessage(err)
        );
      }
    } finally {
      statusLock.current = false;

      if (mountedRef.current) {
        setStatusChecking(false);
      }
    }
  }, [operationId]);

  /* =======================================================
     AUTOMATIC STATUS CHECKING

     Do not automatically resend failed/unknown emails.
  ======================================================= */

  useEffect(() => {
    if (
      !operationId ||
      !["queued", "sending"].includes(status)
    ) {
      return undefined;
    }

    const interval = setInterval(() => {
      if (!document.hidden) {
        checkStatus();
      }
    }, STATUS_INTERVAL);

    return () => clearInterval(interval);
  }, [operationId, status, checkStatus]);

  /* =======================================================
     MODAL CLOSE PROTECTION AND KEYBOARD NAVIGATION
  ======================================================= */

  const closeComposer = () => {
    if (submissionLock.current) {
      return;
    }

    if (uncertain) {
      const confirmed = window.confirm(
        "This email submission is not confirmed.\n\n" +
          "Closing will discard the current retry request. " +
          "Do not create another email until the original operation is verified."
      );

      if (!confirmed) return;
    } else if (
      !submitted &&
      (body.trim() || files.length)
    ) {
      if (
        !window.confirm(
          "Discard this unsent email?"
        )
      ) {
        return;
      }
    }

    onClose?.();
  };

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeComposer();
      return;
    }

    if (event.key !== "Tab") return;

    const elements = Array.from(
      dialogRef.current?.querySelectorAll(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
      ) || []
    ).filter((element) => element.offsetParent !== null);

    if (!elements.length) {
      event.preventDefault();
      return;
    }

    const first = elements[0];
    const last = elements[elements.length - 1];

    if (
      event.shiftKey &&
      document.activeElement === first
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      document.activeElement === last
    ) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="bc-modal-overlay bc-compose-overlay-v3">
      <section
        ref={dialogRef}
        className="bc-modal bc-compose-modal bc-compose-v3"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bc-compose-title"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        {/* COMPOSER HEADER */}

        <header className="bc-compose-header-v3">
          <div className="bc-compose-heading">
            <span className="bc-compose-heading-icon">
              <TitleIcon size={19} />
            </span>

            <div>
              <h2 id="bc-compose-title">
                {title}
              </h2>

              <span>
                Bharat Connect
              </span>
            </div>
          </div>

          <button
            type="button"
            className="bc-compose-close"
            aria-label="Close composer"
            disabled={sending}
            onClick={closeComposer}
          >
            <X size={22} />
          </button>
        </header>

        <form
          className="bc-compose-form-v3"
          onSubmit={sendEmail}
        >
          <div className="bc-compose-content">

            {/* AUTHORIZATION WARNINGS */}

            {!writeEnabled && (
              <div className="bc-compose-notice">
                <ShieldCheck size={18} />

                <span>
                  Sending is currently disabled.
                  You can prepare and review your email.
                </span>
              </div>
            )}

            {writeEnabled &&
              !accountsLoading &&
              !ownerId && (
                <div className="bc-compose-notice">
                  <AlertCircle size={18} />

                  <span>
                    Signed-in account identity is unavailable.
                    Sending remains disabled.
                  </span>
                </div>
              )}

            {ownerId &&
              !accountsLoading &&
              !accounts.length && (
                <div className="bc-compose-notice">
                  <AlertCircle size={18} />

                  <span>
                    {operation !== "new"
                      ? "The original Gmail account is not available for sending under your user profile."
                      : "No approved connected Gmail account is available."}
                  </span>
                </div>
              )}

            {writeEnabled &&
              sender &&
              !senderAllowed && (
                <div className="bc-compose-notice">
                  <ShieldCheck size={18} />

                  <span>
                    Sending is not enabled for this account.
                  </span>
                </div>
              )}

            {error && (
              <div
                className="bc-compose-error"
                role="alert"
              >
                <AlertCircle size={17} />
                <span>{error}</span>
              </div>
            )}

            {/* COMPACT EMAIL FIELDS */}

            <div className="bc-compose-fields">
              <label className="bc-compose-field">
                <span>From</span>

                <select
                  value={accountId}
                  disabled={
                    formLocked ||
                    accountsLoading ||
                    operation !== "new"
                  }
                  onChange={(event) =>
                    setAccountId(event.target.value)
                  }
                >
                  <option value="">
                    {accountsLoading
                      ? "Loading accounts..."
                      : "Select Gmail account"}
                  </option>

                  {accounts.map((account) => (
                    <option
                      key={getAccountId(account)}
                      value={getAccountId(account)}
                    >
                      {accountEmail(account)}
                      {account.sendEnabled !== true
                        ? " — Read only"
                        : ""}
                    </option>
                  ))}
                </select>
              </label>

              <div className="bc-compose-recipient-row">
                <label className="bc-compose-field">
                  <span>To</span>

                  <input
                    type="text"
                    value={to}
                    disabled={formLocked}
                    placeholder="customer@example.com"
                    autoComplete="off"
                    onChange={(event) =>
                      setTo(event.target.value)
                    }
                  />
                </label>

                <div className="bc-compose-recipient-actions">
                  <button
                    type="button"
                    disabled={formLocked}
                    aria-expanded={showCc}
                    onClick={() =>
                      setShowCc((value) => !value)
                    }
                  >
                    CC
                  </button>

                  <button
                    type="button"
                    disabled={formLocked}
                    aria-expanded={showBcc}
                    onClick={() =>
                      setShowBcc((value) => !value)
                    }
                  >
                    BCC
                  </button>
                </div>
              </div>

              {(showCc || cc) && (
                <label className="bc-compose-field">
                  <span>CC</span>

                  <input
                    value={cc}
                    disabled={formLocked}
                    placeholder="Copy recipients"
                    onChange={(event) =>
                      setCc(event.target.value)
                    }
                  />
                </label>
              )}

              {(showBcc || bcc) && (
                <label className="bc-compose-field">
                  <span>BCC</span>

                  <input
                    value={bcc}
                    disabled={formLocked}
                    placeholder="Blind copy recipients"
                    onChange={(event) =>
                      setBcc(event.target.value)
                    }
                  />
                </label>
              )}

              <label className="bc-compose-field">
                <span>Subject</span>

                <input
                  value={subject}
                  maxLength={4000}
                  disabled={formLocked}
                  readOnly={mode === "reply"}
                  placeholder="Email subject"
                  onChange={(event) =>
                    setSubject(event.target.value)
                  }
                />
              </label>
            </div>

            {/* ORIGINAL EMAIL REFERENCE */}

            {mode !== "compose" && (
              <details className="bc-compose-original">
                <summary>
                  <Mail size={15} />

                  <span>
                    Original email:
                    {" "}
                    {message.subject || "(No subject)"}
                  </span>
                </summary>

                <div className="bc-compose-original-content">
                  <p>
                    <strong>From:</strong>
                    {" "}
                    {getEmail(message.from) || "Unknown"}
                  </p>

                  <div>
                    {message.bodyText ||
                      message.textBody ||
                      message.snippet ||
                      "No original text available."}
                  </div>
                </div>
              </details>
            )}

            {/* MESSAGE EDITOR */}

            <label className="bc-compose-editor">
              <span className="bc-compose-editor-label">
                Message
              </span>

              <textarea
                value={body}
                disabled={formLocked}
                rows={10}
                placeholder="Write your business email..."
                onChange={(event) =>
                  setBody(event.target.value)
                }
              />
            </label>

            {mode === "forward" && (
              <p className="bc-compose-forward-note">
                The original email text will be included by
                the backend. Original attachments are not
                automatically forwarded; download and attach
                them manually if required.
              </p>
            )}

            {/* FILE UPLOAD */}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              disabled={formLocked}
              onChange={addFiles}
            />

            {files.length > 0 && (
              <section className="bc-compose-files">
                <div className="bc-compose-files-heading">
                  <span>
                    {files.length} attachment(s)
                  </span>

                  <span>
                    {formatFileSize(attachmentBytes)} / 5 MB
                  </span>
                </div>

                {files.map((file, index) => (
                  <div
                    className="bc-compose-file"
                    key={`${file.name}:${file.lastModified}:${index}`}
                  >
                    <span className="bc-compose-file-icon">
                      <FileText size={19} />
                    </span>

                    <div>
                      <strong title={file.name}>
                        {file.name}
                      </strong>

                      <small>
                        {formatFileSize(file.size)}
                      </small>
                    </div>

                    <button
                      type="button"
                      disabled={formLocked}
                      aria-label={`Remove ${file.name}`}
                      onClick={() => removeFile(index)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </section>
            )}

            {/* OUTBOX STATUS */}

            {status && (
              <div
                className={[
                  "bc-compose-status",
                  status === "sent"
                    ? "is-sent"
                    : ["failed", "unknown"].includes(status)
                    ? "is-warning"
                    : "is-pending",
                ].join(" ")}
                role="status"
              >
                {status === "sent" ? (
                  <CheckCircle2 size={20} />
                ) : ["failed", "unknown"].includes(status) ? (
                  <AlertCircle size={20} />
                ) : (
                  <Clock size={20} />
                )}

                <div>
                  <strong>
                    {STATUS_LABELS[status] || status}
                  </strong>

                  {status === "queued" && (
                    <span>
                      Waiting for the backend outbox worker.
                    </span>
                  )}

                  {status === "unknown" && (
                    <span>
                      Do not resend. Verify Gmail Sent or
                      reconcile the operation first.
                    </span>
                  )}

                  {status === "failed" && (
                    <span>
                      Review the failed operation before
                      creating another email.
                    </span>
                  )}
                </div>
              </div>
            )}

            {uncertain && requestId && (
              <div className="bc-compose-request-id">
                Request ID: {requestId}
              </div>
            )}

            {statusError && (
              <div className="bc-compose-error" role="alert">
                {statusError}
              </div>
            )}
          </div>

          {/* FIXED COMPOSER FOOTER */}

          <footer className="bc-compose-footer-v3">
            {!submitted && !uncertain ? (
              <button
                type="submit"
                className="bc-compose-send"
                disabled={!canSend || sending}
              >
                <Send size={16} />

                {sending ? "Submitting..." : "Send email"}
              </button>
            ) : (
              <button
                type="button"
                className="bc-button bc-button-secondary"
                disabled={sending}
                onClick={closeComposer}
              >
                Close
              </button>
            )}

            <button
              type="button"
              className="bc-compose-attach"
              title="Attach files"
              disabled={formLocked}
              onClick={() =>
                fileInputRef.current?.click()
              }
            >
              <Paperclip size={19} />

              <span>Attach</span>
            </button>

            {uncertain && (
              <button
                type="button"
                className="bc-button bc-button-secondary"
                disabled={
                  sending ||
                  !writeEnabled ||
                  !senderAllowed
                }
                onClick={retrySameSubmission}
              >
                <RefreshCw size={15} />
                Retry same request
              </button>
            )}

            {operationId && (
              <button
                type="button"
                className="bc-button bc-button-secondary"
                disabled={statusChecking}
                onClick={checkStatus}
              >
                <RefreshCw
                  size={15}
                  className={
                    statusChecking
                      ? "bc-v2-spin"
                      : ""
                  }
                />

                {statusChecking
                  ? "Checking..."
                  : "Check status"}
              </button>
            )}

            <span className="bc-compose-footer-status">
              {!writeEnabled
                ? "Read-only mode"
                : submitted
                ? "Outbox operation created"
                : `${files.length}/${MAX_FILES} files`}
            </span>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default BharatConnectCompose;