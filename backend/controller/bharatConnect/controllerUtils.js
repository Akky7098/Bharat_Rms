const crypto = require("node:crypto");

const {
  requireActor,
  requireSuperAdmin,
} = require(
  "../../services/bharatConnect/accessService"
);

const {
  serviceError,
  validEmail,
  normalizeEmail,
} = require(
  "../../services/bharatConnect/helpers"
);

/* =========================================================
   REQUEST METADATA
========================================================= */

function requestMetadata(req, res, next) {
  req.bharatRequestId =
    crypto.randomUUID();

  res.set({
    "X-Request-ID": req.bharatRequestId,

    "Cache-Control":
      "private, no-store, max-age=0",

    "Pragma": "no-cache",

    "X-Content-Type-Options": "nosniff",

    "Access-Control-Expose-Headers":
      "Content-Disposition, X-Request-ID",
  });

  res.vary("Authorization");

  next();
}

/* =========================================================
   BHARAT CONNECT AUTHORIZATION
========================================================= */

function authorize(req, res, next) {
  try {
    req.bharatActor =
      requireActor(req);

    next();
  } catch (error) {
    next(error);
  }
}

function superAdminOnly(req, res, next) {
  try {
    requireSuperAdmin(
      req.bharatActor
    );

    next();
  } catch (error) {
    next(error);
  }
}

/* =========================================================
   ASYNC CONTROLLER HANDLER
========================================================= */

function asyncHandler(handler) {
  return (req, res, next) => {
    return Promise.resolve()
      .then(() => handler(req, res))
      .catch(next);
  };
}

/* =========================================================
   STANDARD SUCCESS RESPONSE
========================================================= */

function success(
  req,
  res,
  data,
  statusCode = 200
) {
  return res.status(statusCode).json({
    success: true,

    requestId:
      req.bharatRequestId,

    data,
  });
}

/* =========================================================
   VALIDATION ERROR
========================================================= */

function invalid(name, message) {
  throw serviceError(
    400,
    "INVALID_REQUEST",
    `${name}: ${message}`
  );
}

/* =========================================================
   REQUEST BODY
========================================================= */

function body(req) {
  const value = req.body;

  if (value == null) {
    return {};
  }

  if (
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    invalid(
      "body",
      "Expected an object"
    );
  }

  return value;
}

/* =========================================================
   OBJECT ID VALIDATION
========================================================= */

function id(
  value,
  name = "id",
  optional = false
) {
  if (
    optional &&
    (
      value === undefined ||
      value === null ||
      value === ""
    )
  ) {
    return null;
  }

  if (
    typeof value !== "string" ||
    !/^[a-fA-F0-9]{24}$/.test(value)
  ) {
    invalid(
      name,
      "Invalid MongoDB ObjectId"
    );
  }

  return value.toLowerCase();
}

/* =========================================================
   STRING VALIDATION
========================================================= */

function string(
  value,
  name,
  {
    required = false,
    max = 500,
    fallback = "",
    trim = true,
  } = {}
) {
  if (
    value === undefined ||
    value === null
  ) {
    if (required) {
      invalid(name, "Required");
    }

    return fallback;
  }

  if (typeof value !== "string") {
    invalid(
      name,
      "Expected a string"
    );
  }

  const result = trim
    ? value.trim()
    : value;

  if (
    required &&
    !result.trim()
  ) {
    invalid(name, "Required");
  }

  if (result.length > max) {
    invalid(
      name,
      `Maximum ${max} characters allowed`
    );
  }

  return result;
}

/* =========================================================
   ENUM VALIDATION
========================================================= */

function choice(
  value,
  name,
  options,
  fallback
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    if (fallback !== undefined) {
      return fallback;
    }

    invalid(name, "Required");
  }

  if (
    typeof value !== "string" ||
    !options.includes(value)
  ) {
    invalid(
      name,
      "Unsupported value"
    );
  }

  return value;
}

/* =========================================================
   BOOLEAN VALIDATION
========================================================= */

function boolean(
  value,
  name,
  fallback = false
) {
  if (
    value === undefined ||
    value === null
  ) {
    return fallback;
  }

  if (
    value === true ||
    value === "true"
  ) {
    return true;
  }

  if (
    value === false ||
    value === "false"
  ) {
    return false;
  }

  invalid(
    name,
    "Expected true or false"
  );
}

/* =========================================================
   INTEGER VALIDATION
========================================================= */

function integer(
  value,
  name,
  {
    min = 1,
    max = 50,
    fallback = 25,
  } = {}
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return fallback;
  }

  if (
    typeof value !== "number" &&
    (
      typeof value !== "string" ||
      !/^\d+$/.test(value)
    )
  ) {
    invalid(
      name,
      "Expected an integer"
    );
  }

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number < min ||
    number > max
  ) {
    invalid(
      name,
      `Must be between ${min} and ${max}`
    );
  }

  return number;
}

/* =========================================================
   DATE VALIDATION

   Accepts:
   YYYY-MM-DD
   ISO 8601 timestamp with timezone
========================================================= */

function date(
  value,
  name,
  required = false
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    if (required) {
      invalid(name, "Required");
    }

    return null;
  }

  if (
    typeof value !== "string" ||
    value.length > 40 ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/
      .test(value)
  ) {
    invalid(
      name,
      "Invalid date format"
    );
  }

  const parsed = new Date(value);

  if (
    !Number.isFinite(
      parsed.getTime()
    )
  ) {
    invalid(name, "Invalid date");
  }

  return parsed.toISOString();
}

/* =========================================================
   MAILBOX VIEW

   Normal User / Admin => my_mailbox
   Super Admin => my_mailbox OR all_customers
========================================================= */

function view(req) {
  const selected = choice(
    req.query.view,

    "view",

    [
      "my_mailbox",
      "all_customers",
    ],

    "my_mailbox"
  );

  if (
    selected === "all_customers"
  ) {
    requireSuperAdmin(
      req.bharatActor
    );
  }

  return selected;
}

/* =========================================================
   PAGINATION
========================================================= */

function pagination(req) {
  return {
    cursor: string(
      req.query.cursor,

      "cursor",

      {
        max: 512,
        fallback: null,
      }
    ),

    limit: integer(
      req.query.limit,

      "limit",

      {
        min: 1,
        max: 50,
        fallback: 25,
      }
    ),
  };
}

/* =========================================================
   EMAIL VALIDATION
========================================================= */

function email(value, name) {
  const address = normalizeEmail(
    string(value, name, {
      required: true,
      max: 320,
    })
  );

  if (!validEmail(address)) {
    invalid(
      name,
      "Invalid email address"
    );
  }

  return address;
}

function emailArray(
  value,
  name
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return [];
  }

  let recipients = value;

  /*
    Multipart forms submit arrays
    as JSON strings.
  */

  if (typeof value === "string") {
    if (value.length > 20000) {
      invalid(
        name,
        "Recipient list too large"
      );
    }

    try {
      recipients = JSON.parse(value);
    } catch {
      invalid(
        name,
        "Expected an email array"
      );
    }
  }

  if (
    !Array.isArray(recipients) ||
    recipients.length > 50
  ) {
    invalid(
      name,
      "Maximum 50 email addresses allowed"
    );
  }

  return [
    ...new Set(
      recipients.map(
        (address) =>
          email(address, name)
      )
    ),
  ];
}

/* =========================================================
   PROCESS-LOCAL CONCURRENCY LIMIT

   Protects expensive Bharat Connect operations
   without blocking other RMS modules.
========================================================= */

const activeOperations = new Map();

async function runLimited(
  group,
  maxConcurrent,
  handler
) {
  const current =
    activeOperations.get(group) || 0;

  if (current >= maxConcurrent) {
    throw serviceError(
      503,
      "BHARAT_CONNECT_BUSY",
      "This operation is busy. Please retry shortly."
    );
  }

  activeOperations.set(
    group,
    current + 1
  );

  try {
    return await handler();
  } finally {
    const remaining =
      (activeOperations.get(group) || 1) - 1;

    if (remaining <= 0) {
      activeOperations.delete(group);
    } else {
      activeOperations.set(
        group,
        remaining
      );
    }
  }
}

/* =========================================================
   PROCESS-LOCAL RATE LIMIT

   Independent of Redis.
========================================================= */

const rateBuckets = new Map();

let lastCleanupAt = 0;

function rateLimit(
  group,
  maxRequests,
  windowMs = 60000
) {
  return (req, res, next) => {
    try {
      const now = Date.now();

      if (
        now - lastCleanupAt > 30000
      ) {
        lastCleanupAt = now;

        for (
          const [key, bucket]
          of rateBuckets
        ) {
          if (
            bucket.expiresAt <= now
          ) {
            rateBuckets.delete(key);
          }
        }
      }

      const key =
        `${group}:${req.bharatActor._id}`;

      let bucket =
        rateBuckets.get(key);

      if (
        !bucket ||
        bucket.expiresAt <= now
      ) {
        if (
          !bucket &&
          rateBuckets.size >= 10000
        ) {
          throw serviceError(
            503,
            "RATE_LIMIT_BUSY",
            "Please retry shortly"
          );
        }

        bucket = {
          count: 0,
          expiresAt:
            now + windowMs,
        };

        rateBuckets.set(
          key,
          bucket
        );
      }

      if (
        bucket.count >= maxRequests
      ) {
        res.set(
          "Retry-After",

          String(
            Math.ceil(
              (bucket.expiresAt - now) /
              1000
            )
          )
        );

        return next(
          serviceError(
            429,
            "RATE_LIMIT_EXCEEDED",
            "Too many requests. Please retry shortly."
          )
        );
      }

      bucket.count++;

      next();
    } catch (error) {
      next(error);
    }
  };
}

/* =========================================================
   ISOLATED ERROR HANDLER

   Never return Google credentials, MongoDB
   error details, OAuth codes or email content.
========================================================= */

function errorHandler(
  error,
  req,
  res,
  next
) {
  if (res.headersSent) {
    return next(error);
  }

  let status = 500;

  let code =
    "BHARAT_CONNECT_ERROR";

  let message =
    "Bharat Connect operation failed";

  const trustedStatuses = [
    400, 401, 403, 404,
    409, 411, 413, 415,
    422, 429, 503,
  ];

  /*
    Errors explicitly generated by our services.
  */

  if (
    trustedStatuses.includes(
      error.statusCode
    ) &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]{2,100}$/
      .test(error.code)
  ) {
    status = error.statusCode;
    code = error.code;
    message = error.message;
  } else if (
    error.name === "MulterError"
  ) {
    status =
      error.code === "LIMIT_FILE_SIZE" ||
      error.code === "LIMIT_FIELD_VALUE"
        ? 413
        : 400;

    code = "INVALID_UPLOAD";

    message =
      "Attachment upload exceeds limits or contains invalid fields";
  } else if (
    error.name === "ValidationError" ||
    error.name === "CastError"
  ) {
    status = 400;
    code = "VALIDATION_FAILED";
    message =
      "One or more supplied values are invalid";
  } else if (
    error.code === 11000
  ) {
    status = 409;
    code = "DUPLICATE_RECORD";
    message =
      "This record already exists";
  } else if (
    error.code === 50 ||
    error.code === "ETIMEDOUT"
  ) {
    status = 503;
    code = "OPERATION_TIMEOUT";
    message =
      "The operation took too long. Please retry";
  } else if (
    error.response?.status === 401 ||
    error.response?.data?.error ===
      "invalid_grant"
  ) {
    status = 409;
    code = "GMAIL_REAUTHORIZATION_REQUIRED";
    message =
      "Reconnect your Gmail account";
  } else if (
    error.response?.status === 429
  ) {
    status = 503;
    code = "GMAIL_TEMPORARILY_BUSY";
    message =
      "Gmail is temporarily busy. Please retry shortly";
  }

  /*
    Safe logs: no request body, tokens,
    Google errors or email subjects.
  */

  if (status >= 500) {
  console.error(
    "BHARAT CONNECT ERROR",
    {
      requestId:
        req.bharatRequestId,

      status,

      code,
    }
  );


}

  return res.status(status).json({
    success: false,

    code,

    message,

    requestId:
      req.bharatRequestId,
  });
}

module.exports = {
  requestMetadata,
  authorize,
  superAdminOnly,
  asyncHandler,
  success,

  body,
  id,
  string,
  choice,
  boolean,
  integer,
  date,

  view,
  pagination,

  email,
  emailArray,

  runLimited,
  rateLimit,
  errorHandler,
};