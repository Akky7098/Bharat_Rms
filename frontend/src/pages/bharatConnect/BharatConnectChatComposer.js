import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  Paperclip,
  AtSign,
  Send,
  X,
  FileText,
  Eye,
  RefreshCw,
  ChevronDown,
  CheckCircle2,
  AlertCircle,
  Clock,
  Mail,
} from "lucide-react";

import {
  getBharatConnectChatComposerContext,
  sendBharatConnectChatMessage,
  getBharatConnectOutboxStatus,
  reconcileBharatConnectOutbox,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

/* =========================================================
   BHARAT CONNECT - CUSTOMER CHAT COMPOSER
========================================================= */

const DEFAULT_LIMIT = 5 * 1024 * 1024;

const POLL_MS = 5000;

const MAX_POLLS = 12;

const SUBJECTS = {
  enquiry: "Material enquiry",
  quotation: "Quotation",
  purchase_order: "Purchase order",
  dispatch: "Dispatch update",
  payment: "Payment update",
  quality: "Quality update",
  rejection: "Material rejection",
  documents: "Documents",
  other: "Business communication",
};

/*
  Preserve unresolved email submissions in memory
  when switching between customers.

  Do not store message bodies or attachment content
  in localStorage or sessionStorage.
*/

const unsettled = new Map();

/* =========================================================
   HELPERS
========================================================= */

function resultOf(response) {
  if (response?.success === false) {
    throw new Error(
      response.message || "Request failed."
    );
  }

  return response?.data ?? response;
}

function bytes(value) {
  return new TextEncoder()
    .encode(value || "")
    .length;
}

function fileSize(size) {
  return size < 1024 * 1024
    ? `${(size / 1024).toFixed(1)} KB`
    : `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function waiting(status) {
  return (
    status === "queued" ||
    status === "sending"
  );
}

function unresolved(status) {
  return (
    waiting(status) ||
    status === "unknown"
  );
}

/* UNIQUE REQUEST ID */

function newRequestId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }

  const values = new Uint8Array(16);

  window.crypto.getRandomValues(values);

  return Array.from(
    values,

    value =>
      value.toString(16).padStart(2, "0")
  ).join("");
}

/* =========================================================
   DETECT @MENTIONS

   Do not mistake a normal email address for a mention.

   Example:
     "Please check @info" => info

     "info@company.com" => no mention
========================================================= */

function mentionAt(text, cursor) {
  const match =
    /(?:^|\s)@([a-z0-9._+-]*)$/i.exec(
      text.slice(0, cursor)
    );

  return match
    ? {
        query: match[1],

        start:
          cursor - match[1].length - 1,

        end: cursor,
      }
    : null;
}

/* =========================================================
   LOCAL ATTACHMENT PREVIEW

   Preview locally selected PDF and raster images.

   No upload is needed to preview a selected file.
   HTML, SVG and executable files are not rendered.
========================================================= */

function AttachmentPreview({
  file,
  onClose,
}) {
  const [url, setUrl] = useState("");

  const dialog = useRef(null);

  const image = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
  ].includes(file.type);

  const pdf =
    file.type === "application/pdf" &&
    /\.pdf$/i.test(file.name);

  useEffect(() => {
    const next = URL.createObjectURL(file);

    setUrl(next);

    const element = dialog.current;

    if (element?.showModal) {
      element.showModal();
    } else {
      element?.setAttribute("open", "");
    }

    return () => {
      URL.revokeObjectURL(next);

      if (element?.open) {
        element.close?.();
      }
    };
  }, [file]);

  return (
    <dialog
      className="bc-chat-preview-dialog"
      ref={dialog}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <div>
          <strong>{file.name}</strong>

          <small>
            {fileSize(file.size)}
          </small>
        </div>

        <button
          type="button"
          className="bc-chat-icon"
          aria-label="Close preview"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </header>

      {url && image ? (
        <img
          src={url}
          alt={file.name}
        />

      ) : url && pdf ? (
        <iframe
          title={file.name}
          src={url}
          sandbox=""
        />

      ) : (
        <p className="bc-chat-muted">
          This file type has no inline preview.
          The original file can still be attached.
        </p>
      )}

      {url && (
        <footer>
          {pdf && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open PDF in browser
            </a>
          )}

          <a
            href={url}
            download={file.name}
          >
            Download file
          </a>
        </footer>
      )}
    </dialog>
  );
}

/* =========================================================
   MAIN CHAT COMPOSER
========================================================= */

export default function BharatConnectChatComposer({
  customerId,

  customerName,

  view,

  category = "all",

  userKey,

  writeEnabled = false,

  onSent,

  onAdvancedCompose,
}) {
  const draftKey = userKey
    ? `${userKey}:${view}:${customerId}`
    : null;

  const initial = useRef(
    draftKey
      ? unsettled.get(draftKey)
      : null
  ).current;

  const previous = initial?.attempt;

  /* COMPOSER CONTEXT */

  const [context, setContext] =
    useState(null);

  const [contextLoading, setContextLoading] =
    useState(false);

  const [contextError, setContextError] =
    useState("");

  /* EMAIL DRAFT */

  const [senderId, setSenderId] =
    useState(previous?.accountId || "");

  const [to, setTo] =
    useState(previous?.payload.to || []);

  const [cc, setCc] =
    useState(previous?.payload.cc || []);

  const [text, setText] =
    useState(previous?.payload.text || "");

  const [subject, setSubject] =
    useState(previous?.payload.subject ?? null);

  const [files, setFiles] =
    useState(previous?.files || []);

  const [preview, setPreview] =
    useState(null);

  const [mention, setMention] =
    useState(null);

  const [review, setReview] =
    useState(Boolean(previous));

  const [error, setError] =
    useState("");

  /* OUTBOX STATE */

  const [attempt, setAttempt] =
    useState(previous || null);

  const [submitting, setSubmitting] =
    useState(false);

  const [operation, setOperation] =
    useState(initial?.operation || null);

  const [statusBusy, setStatusBusy] =
    useState(false);

  const [statusNotice, setStatusNotice] =
    useState("");

  /* REQUEST CONTROL */

  const inputRef = useRef(null);

  const fileRef = useRef(null);

  const mounted = useRef(true);

  const contextRef = useRef(null);

  const contextRequest = useRef(null);

  const submitBusy = useRef(false);

  const statusBusyRef = useRef(false);

  const sentNotified = useRef(null);

  const operationRef = useRef(
    initial?.operation || null
  );

  const lastSubmitted = useRef(null);

  const onSentRef = useRef(onSent);

  useEffect(() => {
    onSentRef.current = onSent;
  }, [onSent]);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;

      contextRequest.current?.abort();

      contextRequest.current = null;
    };
  }, []);

  /* =======================================================
     PRESERVE UNRESOLVED SUBMISSIONS
  ======================================================= */

  const remember = useCallback(
    (pending, outbox, expected = null) => {
      if (!draftKey) return;

      const current =
        unsettled.get(draftKey);

      if (
        expected &&
        current &&
        (
          current.attempt
            ? current.attempt.payload.idempotencyKey !== expected
            : String(current.operation?._id) !== String(expected) &&
              String(current.operation?._id) !== String(outbox?._id)
        )
      ) {
        return;
      }

      if (
        pending ||
        unresolved(outbox?.status)
      ) {
        unsettled.set(draftKey, {
          attempt: pending,

          operation: outbox,
        });

      } else {
        unsettled.delete(draftKey);
      }
    },

    [draftKey]
  );

  /* =======================================================
     LOAD CUSTOMER RECIPIENTS ON DEMAND

     Do not query the composer context every time
     the live customer timeline refreshes.
  ======================================================= */

  const loadContext = useCallback(
    async (force = false) => {
      if (
        contextRequest.current ||

        (contextRef.current && !force)
      ) {
        return;
      }

      const controller =
        new AbortController();

      contextRequest.current =
        controller;

      setContextLoading(true);

      setContextError("");

      try {
        const result = resultOf(
          await getBharatConnectChatComposerContext(
            customerId,

            { view },

            {
              signal: controller.signal,
            }
          )
        );

        if (
          !Array.isArray(result?.senders) ||
          !Array.isArray(result?.recipients) ||
          !Array.isArray(result?.ccDirectory)
        ) {
          throw new Error(
            "Invalid composer response."
          );
        }

        if (
          !mounted.current ||
          controller.signal.aborted
        ) {
          return;
        }

        contextRef.current = result;

        setContext(result);

        if (!initial?.attempt) {
          setSenderId(old =>
            result.senders.some(
              item =>
                String(item.accountId) === old
            )
              ? old
              : String(
                  result.suggestedSenderId || ""
                )
          );

          setTo(old => {
            const valid = old.filter(
              email =>
                result.recipients.some(
                  item =>
                    item.email === email
                )
            );

            return valid.length
              ? valid
              : result.suggestedTo
              ? [result.suggestedTo]
              : [];
          });

          setCc(old =>
            old.filter(email =>
              result.ccDirectory.some(
                item =>
                  item.email === email
              )
            )
          );
        }

      } catch (err) {
        if (
          mounted.current &&
          !controller.signal.aborted
        ) {
          setContextError(
            getBharatConnectErrorMessage(err)
          );
        }

      } finally {
        if (
          contextRequest.current === controller
        ) {
          contextRequest.current = null;

          if (mounted.current) {
            setContextLoading(false);
          }
        }
      }
    },

    [customerId, view, initial]
  );

  useEffect(() => {
    if (initial?.attempt) {
      loadContext();
    }
  }, [initial, loadContext]);

  /* =======================================================
     AVAILABLE RECIPIENTS AND SENDER
  ======================================================= */

  const senders =
    context?.senders || [];

  const recipients =
    context?.recipients || [];

  const directory =
    context?.ccDirectory || [];

  const sender = senders.find(
    item =>
      String(item.accountId) === senderId
  );

  const defaultSubject =
    `${SUBJECTS[category] || "Business communication"} - ${customerName || "Customer"}`
      .replace(/[\r\n]/g, " ")
      .slice(0, 4000);

  const emailSubject =
    subject ?? defaultSubject;

  /* ATTACHMENT AND MESSAGE LIMITS */

  const maxFiles =
    context?.limits?.maxAttachments || 10;

  const maxBytes =
    context?.limits?.maxAttachmentBytes ||
    DEFAULT_LIMIT;

  const maxBody =
    context?.limits?.maxBodyBytes ||
    512 * 1024;

  const totalBytes =
    files.reduce(
      (sum, file) => sum + file.size,
      0
    ) + bytes(text);

  const locked =
    Boolean(attempt || submitting);

  const outboxPending =
    unresolved(operation?.status);

  const sendingAllowed = Boolean(
    writeEnabled &&

    context?.sendingEnabled &&

    sender?.canSend
  );

  /* =======================================================
     @MENTION SUGGESTIONS
  ======================================================= */

  const mentionOptions = mention
    ? directory
        .filter(item => {
          if (
            cc.includes(item.email) ||

            item.email === sender?.email
          ) {
            return false;
          }

          const query =
            mention.query.toLowerCase();

          return [
            item.alias,
            item.name,
            item.email,
          ].some(value =>
            String(value || "")
              .toLowerCase()
              .includes(query)
          );
        })
        .slice(0, 8)
    : [];

  const updateText = event => {
    const value = event.target.value;

    setText(value);

    setMention(
      mentionAt(
        value,

        event.target.selectionStart
      )
    );

    setReview(false);

    setError("");
  };

  /* =======================================================
     ADD INTERNAL RECIPIENT TO CC

     Remove the selected @mention from the actual
     message body.
  ======================================================= */

  const chooseCc = item => {
    if (
      locked ||
      cc.includes(item.email)
    ) {
      return;
    }

    if (
      to.length + cc.length >= 50
    ) {
      setError(
        "Maximum 50 recipients allowed."
      );

      return;
    }

    setCc(old => [
      ...old,

      item.email,
    ]);

    if (mention?.start != null) {
      const start = mention.start;

      setText(old =>
        old.slice(0, start) +
        old.slice(mention.end)
      );

      requestAnimationFrame(() => {
        inputRef.current?.focus();

        inputRef.current?.setSelectionRange(
          start,

          start
        );
      });
    }

    setMention(null);

    setReview(false);

    setError("");
  };

  /* =======================================================
     ADD ATTACHMENTS
  ======================================================= */

  const addFiles = event => {
    const added = Array.from(
      event.target.files || []
    );

    event.target.value = "";

    if (
      locked ||
      !added.length
    ) {
      return;
    }

    const next = [...files];

    for (const file of added) {
      const duplicate = next.some(
        old =>
          old.name === file.name &&
          old.size === file.size &&
          old.lastModified === file.lastModified
      );

      if (!duplicate) {
        next.push(file);
      }
    }

    if (next.length > maxFiles) {
      setError(
        `Maximum ${maxFiles} attachments allowed.`
      );

      return;
    }

    const combinedBytes =
      next.reduce(
        (sum, file) => sum + file.size,

        0
      ) + bytes(text);

    if (combinedBytes > maxBytes) {
      setError(
        `Message and attachments must not exceed ${fileSize(maxBytes)}.`
      );

      return;
    }

    setFiles(next);

    setReview(false);

    setError("");

    loadContext();
  };

  /* =======================================================
     VALIDATE CURRENT DRAFT
  ======================================================= */

  function validateDraft() {
    if (!context) {
      return "Load the recipient directory first.";
    }

    if (!sender) {
      return "Select your approved Gmail account.";
    }

    if (
      !to.length ||

      to.some(email =>
        !recipients.some(
          item => item.email === email
        )
      )
    ) {
      return "Select at least one customer recipient.";
    }

    if (
      cc.some(email =>
        !directory.some(
          item => item.email === email
        )
      )
    ) {
      return "Select CC from the company directory.";
    }

    if (to.length + cc.length > 50) {
      return "Maximum 50 recipients allowed.";
    }

    if (
      !emailSubject.trim() ||

      /[\r\n]/.test(emailSubject) ||

      emailSubject.length > 4000
    ) {
      return "Enter a valid email subject.";
    }

    if (
      !text.trim() &&
      !files.length
    ) {
      return "Type a message or attach a file.";
    }

    if (
      bytes(text) > maxBody ||

      totalBytes > maxBytes ||

      files.length > maxFiles
    ) {
      return "Message or attachments exceed the allowed size.";
    }

    if (outboxPending) {
      return "Wait for the previous message status before sending another.";
    }

    return "";
  }

  /* =======================================================
     OPEN COMPACT EMAIL REVIEW

     Review remains available even when actual
     email sending is disabled.
  ======================================================= */

  const openReview = () => {
    if (!context) {
      loadContext(true);

      return;
    }

    const problem = validateDraft();

    setError(problem);

    if (!problem) {
      setMention(null);

      setReview(true);
    }
  };

  /* =======================================================
     APPLY AUTHORIZED OUTBOX STATUS
  ======================================================= */

  const applyOperation = useCallback(
    (next, requestKey = null) => {
      if (
        !next?._id ||
        !next.status
      ) {
        throw new Error(
          "Email operation status is unavailable."
        );
      }

      const current =
        operationRef.current;

      if (
        !requestKey &&
        String(current?._id) !== String(next._id)
      ) {
        return;
      }

      if (
        String(current?._id) === String(next._id) &&

        ["sent", "failed"].includes(current.status) &&

        current.status !== next.status
      ) {
        return;
      }

      operationRef.current = next;

      remember(
        null,

        next,

        requestKey || next._id
      );

      if (!mounted.current) {
        return;
      }

      setOperation(next);

      setStatusNotice("");

      if (
        next.status === "sent" &&

        sentNotified.current !== next._id
      ) {
        sentNotified.current = next._id;

        try {
          onSentRef.current?.();

        } catch {
          // Preserve the confirmed sent status.
        }
      }
    },

    [remember]
  );

  /* =======================================================
     SUBMIT AN IMMUTABLE EMAIL REQUEST

     Preserve the same idempotency key if the
     queue acknowledgement becomes uncertain.
  ======================================================= */

  const submit = async snapshot => {
    if (submitBusy.current) {
      return;
    }

    submitBusy.current = true;

    setSubmitting(true);

    setAttempt(snapshot);

    setError("");

    setStatusNotice("");

    remember(snapshot, null);

    try {
      const result = resultOf(
        await sendBharatConnectChatMessage(
          customerId,

          snapshot.accountId,

          snapshot.payload,

          snapshot.files,

          view
        )
      );

      if (
        !result?._id ||
        !result.status
      ) {
        throw new Error(
          "Email queue acknowledgement is unavailable."
        );
      }

      lastSubmitted.current =
        snapshot;

      applyOperation(
        result,

        snapshot.payload.idempotencyKey
      );

      if (mounted.current) {
        setAttempt(null);

        setText("");

        setFiles([]);

        setCc([]);

        setSubject(null);

        setReview(false);
      }

    } catch (err) {
      const status =
        err?.response?.status;

      const rejected =
        !snapshot.uncertain &&

        [
          400,
          401,
          403,
          404,
          411,
          413,
          415,
          422,
          429,
        ].includes(status);

      const pending =
        rejected
          ? null
          : {
              ...snapshot,

              uncertain: true,
            };

      const stored = draftKey
        ? unsettled.get(draftKey)
        : null;

      if (!stored?.operation) {
        remember(
          pending,

          null,

          snapshot.payload.idempotencyKey
        );
      }

      if (mounted.current) {
        setAttempt(pending);

        setError(
          rejected
            ? getBharatConnectErrorMessage(err)
            : "Queue acknowledgement unavailable. Retry the same request; do not create another copy."
        );
      }

    } finally {
      submitBusy.current = false;

      if (mounted.current) {
        setSubmitting(false);
      }
    }
  };

  /* =======================================================
     CONFIRM AND SEND
  ======================================================= */

  const confirmSend = () => {
    if (
      !sendingAllowed ||

      attempt ||

      submitBusy.current
    ) {
      return;
    }

    const problem = validateDraft();

    if (problem) {
      setError(problem);

      return;
    }

    submit({
      accountId: senderId,

      files: [...files],

      payload: {
        operation: "new",

        to: [...to],

        cc: [...cc],

        text,

        subject: emailSubject.trim(),

        idempotencyKey: newRequestId(),
      },
    });
  };

  /* =======================================================
     OUTBOX STATUS POLLING

     Poll only when a message is queued or sending.

     No continuous polling when the composer is idle.
  ======================================================= */

  const operationId =
    operation?._id;

  const operationStatus =
    operation?.status;

  useEffect(() => {
    if (
      !operationId ||

      !waiting(operationStatus)
    ) {
      return undefined;
    }

    const controller =
      new AbortController();

    let timer;

    let checks = 0;

    let active = true;

    const poll = async () => {
      if (
        !active ||
        controller.signal.aborted
      ) {
        return;
      }

      checks++;

      try {
        const next = resultOf(
          await getBharatConnectOutboxStatus(
            operationId,

            {
              signal: controller.signal,
            }
          )
        );

        if (!active) return;

        applyOperation(next);

        if (!waiting(next.status)) {
          return;
        }

      } catch {
        if (active) {
          setStatusNotice(
            "Status check delayed. No automatic resend."
          );
        }
      }

      if (
        active &&
        checks < MAX_POLLS
      ) {
        timer = setTimeout(
          poll,

          POLL_MS
        );

      } else if (active) {
        setStatusNotice(
          "Still awaiting delivery. Use Check status."
        );
      }
    };

    timer = setTimeout(
      poll,

      POLL_MS
    );

    return () => {
      active = false;

      controller.abort();

      clearTimeout(timer);
    };

  }, [
    operationId,

    operationStatus,

    applyOperation,
  ]);

  /* MANUAL STATUS CHECK */

  const checkStatus = async (
    reconcile = false
  ) => {
    if (
      !operationId ||

      statusBusyRef.current
    ) {
      return;
    }

    statusBusyRef.current = true;

    setStatusBusy(true);

    try {
      const next = resultOf(
        reconcile

          ? await reconcileBharatConnectOutbox(
              operationId
            )

          : await getBharatConnectOutboxStatus(
              operationId
            )
      );

      applyOperation(next);

    } catch (err) {
      if (mounted.current) {
        setStatusNotice(
          getBharatConnectErrorMessage(err)
        );
      }

    } finally {
      statusBusyRef.current = false;

      if (mounted.current) {
        setStatusBusy(false);
      }
    }
  };

  const statusLabels = {
    queued:
      "Queued · waiting for Gmail",

    sending:
      "Sending via Gmail…",

    sent:
      "Sent via Gmail",

    failed:
      "Email could not be sent",

    unknown:
      "Delivery uncertain · do not resend",
  };

  /* =======================================================
     RENDER CHAT COMPOSER
  ======================================================= */

  return (
    <section
      className="bc-quick-composer"
      aria-label="Customer chat composer"
    >
      {contextLoading && (
        <small
          className="bc-chat-muted"
          role="status"
        >
          Loading customer recipients…
        </small>
      )}

      {contextError && (
        <div
          className="bc-chat-error"
          role="alert"
        >
          {contextError}

          <button
            type="button"
            className="bc-chat-link"
            onClick={() => loadContext(true)}
          >
            Retry
          </button>
        </div>
      )}

      {/* CUSTOMER TO RECIPIENTS */}

      {(context || attempt) && (
        <>
          <div className="bc-chat-recipients">
            <span className="bc-chat-label">
              To
            </span>

            {to.map(email => (
              <span
                className="bc-chat-chip"
                key={email}
                title={email}
              >
                {recipients.find(
                  item => item.email === email
                )?.name || email}

                <button
                  type="button"
                  disabled={locked}
                  aria-label={`Remove ${email}`}
                  onClick={() => {
                    setTo(old =>
                      old.filter(x => x !== email)
                    );

                    setReview(false);
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}

            {!attempt && (
              <select
                aria-label="Add customer recipient"
                value=""
                disabled={
                  locked ||

                  !recipients.some(
                    item => !to.includes(item.email)
                  )
                }
                onChange={event => {
                  const email = event.target.value;

                  if (
                    email &&
                    to.length + cc.length < 50
                  ) {
                    setTo(old => [
                      ...old,

                      email,
                    ]);

                    setReview(false);

                    setError("");
                  }
                }}
              >
                <option value="">
                  {to.length
                    ? "+ Recipient"
                    : recipients.length
                    ? "Select customer contact"
                    : "No recipient suggestions"}
                </option>

                {recipients
                  .filter(
                    item => !to.includes(item.email)
                  )
                  .map(item => (
                    <option
                      key={item.email}
                      value={item.email}
                    >
                      {item.name !== item.email
                        ? `${item.name} - `
                        : ""}

                      {item.email}

                      {item.verified
                        ? " (verified)"
                        : " (previous email)"}
                    </option>
                  ))}
              </select>
            )}

            {/* FROM ACCOUNT */}

            <div className="bc-chat-from">
              <span className="bc-chat-label">
                From
              </span>

              {senders.length === 1 ? (
                <span title={sender?.email}>
                  {sender?.email || senders[0].email}
                </span>

              ) : (
                <select
                  value={senderId}
                  aria-label="Sending account"
                  disabled={locked}
                  onChange={event => {
                    const nextId =
                      event.target.value;

                    setSenderId(nextId);

                    setCc(old =>
                      old.filter(
                        email =>
                          email !== senders.find(
                            item =>
                              String(item.accountId) === nextId
                          )?.email
                      )
                    );

                    setReview(false);
                  }}
                >
                  <option value="">
                    {senders.length
                      ? "Select Gmail account"
                      : "No approved account"}
                  </option>

                  {senders.map(item => (
                    <option
                      key={item.accountId}
                      value={String(item.accountId)}
                    >
                      {item.email}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* SELECTED CC RECIPIENTS */}

          {cc.length > 0 && (
            <div className="bc-chat-cc">
              <span className="bc-chat-label">
                CC
              </span>

              {cc.map(email => (
                <span
                  className="bc-chat-chip bc-chat-cc-chip"
                  key={email}
                  title={email}
                >
                  @{directory.find(
                    item => item.email === email
                  )?.alias || email.split("@")[0]}

                  <button
                    type="button"
                    disabled={locked}
                    aria-label={`Remove CC ${email}`}
                    onClick={() => {
                      setCc(old =>
                        old.filter(x => x !== email)
                      );

                      setReview(false);
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </>
      )}

      {/* ATTACHMENT CARDS */}

      {files.length > 0 && (
        <div className="bc-chat-files">
          {files.map((file, index) => (
            <div
              className="bc-chat-file"
              key={`${file.name}:${file.lastModified}:${index}`}
            >
              <FileText size={18} />

              <button
                type="button"
                className="bc-chat-file-name"
                onClick={() => setPreview(file)}
                title={file.name}
              >
                <strong>{file.name}</strong>

                <small>
                  {fileSize(file.size)}
                </small>
              </button>

              <button
                type="button"
                className="bc-chat-icon"
                title="Preview attachment"
                aria-label={`Preview ${file.name}`}
                onClick={() => setPreview(file)}
              >
                <Eye size={15} />
              </button>

              <button
                type="button"
                className="bc-chat-icon"
                disabled={locked}
                aria-label={`Remove ${file.name}`}
                onClick={() => {
                  setFiles(old =>
                    old.filter(
                      (_, i) => i !== index
                    )
                  );

                  setReview(false);
                }}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* @MENTION DIRECTORY */}

      {mention && (
        <div
          className="bc-chat-mentions"
          aria-label="Company CC suggestions"
        >
          <div className="bc-chat-mention-heading">
            <strong>Add to CC</strong>

            {mention.start == null && (
              <input
                aria-label="Find colleague"
                placeholder="Search name or email"
                value={mention.query}
                onChange={event =>
                  setMention({
                    ...mention,

                    query: event.target.value,
                  })
                }
              />
            )}

            <button
              type="button"
              className="bc-chat-icon"
              aria-label="Close CC suggestions"
              onClick={() => setMention(null)}
            >
              <X size={16} />
            </button>
          </div>

          {contextLoading ? (
            <small>
              Loading company directory…
            </small>

          ) : mentionOptions.length ? (
            mentionOptions.map(item => (
              <button
                type="button"
                key={item.email}
                className="bc-chat-mention-option"
                onClick={() => chooseCc(item)}
              >
                <span className="bc-chat-mention-avatar">
                  @
                </span>

                <span>
                  <strong>
                    @{item.alias}
                  </strong>

                  <small>
                    {item.email}
                  </small>
                </span>

                <span className="bc-chat-muted">
                  CC
                </span>
              </button>
            ))

          ) : (
            <small>
              No matching company address.
            </small>
          )}
        </div>
      )}

      {/* ==================================================
          PRIMARY CHAT INPUT
      ================================================== */}

      <div className="bc-chat-input-row">
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={addFiles}
        />

        <button
          type="button"
          className="bc-chat-icon"
          title="Attach documents"
          aria-label="Attach documents"
          disabled={locked}
          onClick={() => {
            loadContext();

            fileRef.current?.click();
          }}
        >
          <Paperclip size={21} />
        </button>

        <button
          type="button"
          className="bc-chat-icon"
          title="Mention colleague in CC"
          aria-label="Add colleague to CC"
          aria-expanded={Boolean(mention)}
          disabled={locked}
          onClick={() => {
            loadContext();

            setMention(old =>
              old
                ? null
                : {
                    query: "",

                    start: null,

                    end: null,
                  }
            );
          }}
        >
          <AtSign size={21} />
        </button>

        <textarea
          ref={inputRef}
          rows={2}
          value={text}
          disabled={locked}
          maxLength={maxBody}
          placeholder="Type a message or attach a file…"
          aria-label="Customer email message"
          onFocus={() => loadContext()}
          onChange={updateText}
          onKeyDown={event => {
            if (event.key === "Escape") {
              setMention(null);
            }

            if (
              event.key === "Enter" &&

              mention &&

              mentionOptions.length === 1
            ) {
              event.preventDefault();

              chooseCc(mentionOptions[0]);

            } else if (
              event.key === "Enter" &&

              (event.ctrlKey || event.metaKey)
            ) {
              event.preventDefault();

              openReview();
            }
          }}
        />

        <button
          type="button"
          className="bc-chat-send"
          disabled={
            locked ||

            contextLoading ||

            outboxPending
          }
          aria-label="Review email before sending"
          title="Review email"
          onClick={openReview}
        >
          <Send size={20} />
        </button>
      </div>

      {/* SENDING PERMISSION INDICATOR */}

      {context &&
        !sendingAllowed &&
        !review &&
        !attempt && (
          <small className="bc-chat-muted">
            Sending disabled · You can prepare and
            review an email.
          </small>
        )}

      {error && (
        <div
          className="bc-chat-error"
          role="alert"
        >
          <AlertCircle size={15} />

          {error}
        </div>
      )}

      {/* ==================================================
          COMPACT CONFIRMATION PANEL
      ================================================== */}

      {(review || attempt) && (
        <div className="bc-chat-review">
          <div className="bc-chat-review-heading">
            <strong>
              Review email
            </strong>

            <button
              type="button"
              className="bc-chat-icon"
              aria-label="Close review"
              disabled={locked}
              onClick={() => setReview(false)}
            >
              <ChevronDown size={17} />
            </button>
          </div>

          <div className="bc-chat-review-addresses">
            <div>
              <span>From</span>

              <strong>
                {sender?.email ||
                  "Selected Gmail account"}
              </strong>
            </div>

            <div>
              <span>To</span>

              <strong>
                {to.join(", ")}
              </strong>
            </div>

            {cc.length > 0 && (
              <div>
                <span>CC</span>

                <strong>
                  {cc.join(", ")}
                </strong>
              </div>
            )}
          </div>

          <label className="bc-chat-subject">
            Subject

            <input
              value={emailSubject}
              maxLength={4000}
              disabled={locked}
              onChange={event =>
                setSubject(event.target.value)
              }
            />
          </label>

          <div className="bc-chat-review-actions">
            <small>
              {files.length} attachment
              {files.length === 1 ? "" : "s"}

              {" · "}

              {fileSize(totalBytes)}
            </small>

            {attempt ? (
              <button
                type="button"
                className="bc-chat-confirm"
                disabled={
                  submitting ||

                  !sendingAllowed
                }
                onClick={() => submit(attempt)}
              >
                {submitting
                  ? "Submitting…"
                  : "Retry same request"}
              </button>

            ) : (
              <button
                type="button"
                className="bc-chat-confirm"
                disabled={
                  !sendingAllowed ||

                  outboxPending ||

                  submitting
                }
                onClick={confirmSend}
              >
                <Mail size={15} />

                {sendingAllowed
                  ? "Confirm & send email"
                  : "Sending disabled"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ==================================================
          EMAIL DELIVERY STATUS
      ================================================== */}

      {operation && (
        <div
          className={`bc-chat-outbox bc-chat-status-${operation.status}`}
          role="status"
        >
          {operation.status === "sent" ? (
            <CheckCircle2 size={16} />

          ) : waiting(operation.status) ? (
            <Clock size={16} />

          ) : (
            <AlertCircle size={16} />
          )}

          <span>
            {statusLabels[operation.status] ||
              operation.status}

            {statusNotice && (
              <small>
                {statusNotice}
              </small>
            )}
          </span>

          {outboxPending && (
            <button
              type="button"
              className="bc-chat-link"
              disabled={statusBusy}
              onClick={() =>
                checkStatus(
                  operation.status === "unknown"
                )
              }
            >
              <RefreshCw size={13} />

              {statusBusy
                ? "Checking…"
                : operation.status === "unknown"
                ? "Check Gmail"
                : "Check status"}
            </button>
          )}

          {operation.status === "failed" &&
            lastSubmitted.current &&
            !text &&
            !files.length && (
              <button
                type="button"
                className="bc-chat-link"
                onClick={() => {
                  const saved =
                    lastSubmitted.current;

                  setText(saved.payload.text);

                  setTo(saved.payload.to);

                  setCc(saved.payload.cc);

                  setFiles(saved.files);

                  setSubject(saved.payload.subject);

                  setSenderId(saved.accountId);

                  setReview(false);

                  setOperation(null);

                  operationRef.current = null;

                  lastSubmitted.current = null;

                  loadContext();
                }}
              >
                Restore draft
              </button>
            )}

          {!outboxPending && (
            <button
              type="button"
              className="bc-chat-icon"
              aria-label="Dismiss status"
              onClick={() => {
                operationRef.current = null;

                setOperation(null);
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {/* OPTIONAL ADVANCED COMPOSER */}

      {context &&
        (
          !recipients.length ||
          !senders.length
        ) &&
        onAdvancedCompose && (
          <button
            type="button"
            className="bc-chat-link"
            disabled={locked}
            onClick={onAdvancedCompose}
          >
            Open advanced email composer
          </button>
        )}

      {/* LOCAL ATTACHMENT PREVIEW */}

      {preview && (
        <AttachmentPreview
          file={preview}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}