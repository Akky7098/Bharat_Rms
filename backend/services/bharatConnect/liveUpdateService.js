"use strict";

const crypto = require("node:crypto");

const {
  Sync,
  User,
} = require("./models");

const {
  config,
} = require("./config");

const {
  getAuthorizedAccounts,
  validateView,
} = require("./accessService");

const {
  isUserActive,
} = require("../../util/userAccountStatus");

const {
  serviceError,
} = require("./helpers");

const CHECK_INTERVAL_MS = 5000;

const MAX_STREAM_MS = 55000;

const HEARTBEAT_INTERVAL_MS = 15000;

async function currentActor(
  original
) {
  const user =
    await User.findById(
      original._id
    )
      .select("_id role status")
      .maxTimeMS(
        config.mongoTimeoutMs
      )
      .lean();

  if (
    !user ||

    !isUserActive(user) ||

    user.role !== original.role
  ) {
    throw serviceError(
      403,

      "LIVE_ACCESS_REVOKED",

      "Live communication access has changed."
    );
  }

  return user;
}

async function getRevisionSignature(
  actor,
  view
) {
  const accounts =
    await getAuthorizedAccounts(
      actor,

      view
    );

  const ids =
    accounts.map(
      account => account._id
    );

  const states = await Sync.find({
    accountId: {
      $in: ids,
    },
  })
    .select(
      "accountId liveRevision"
    )
    .maxTimeMS(
      config.mongoTimeoutMs
    )
    .lean();

  const revisions = new Map(
    states.map(
      state => [
        String(state.accountId),

        Number(
          state.liveRevision || 0
        ),
      ]
    )
  );

  const signature = ids
    .map(id => String(id))
    .sort()
    .map(id => [
      id,

      revisions.get(id) || 0,
    ]);

  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify(signature)
    )
    .digest("hex");
}

async function streamUpdates(
  req,
  res,
  next
) {
  let closed = false;

  let checkTimer;

  let lifetimeTimer;

  let heartbeatTimer;

  function close() {
    if (closed) return;

    closed = true;

    clearTimeout(checkTimer);

    clearTimeout(lifetimeTimer);

    clearInterval(heartbeatTimer);

    if (
      res.headersSent &&
      !res.destroyed &&
      !res.writableEnded
    ) {
      res.end();
    }
  }

  function writeEvent(event) {
    if (
      closed ||
      res.destroyed ||
      res.writableEnded
    ) {
      return;
    }

    const accepted = res.write(
      `event: ${event}\ndata: {}\n\n`
    );

    res.flush?.();

    if (!accepted) {
      close();
    }
  }

  res.once("close", close);

  try {
    const view =
      req.query.view ||
      "my_mailbox";

    if (typeof view !== "string") {
      throw serviceError(
        400,

        "INVALID_VIEW",

        "Invalid live communication view."
      );
    }

    validateView(
      req.bharatActor,

      view
    );

    const actor =
      await currentActor(
        req.bharatActor
      );

    let previous =
      await getRevisionSignature(
        actor,

        view
      );

    if (closed) return;

    res.status(200);

    res.set({
      "Content-Type":
        "text/event-stream; charset=utf-8",

      "Cache-Control":
        "no-cache, no-store, no-transform",

      "X-Accel-Buffering":
        "no",

      "X-Content-Type-Options":
        "nosniff",
    });

    res.flushHeaders();

    // Reload authorized records after initial
    // connection or reconnection.

    writeEvent("ready");

    if (closed) return;

    async function check() {
      if (closed) return;

      try {
        const activeActor =
          await currentActor(
            req.bharatActor
          );

        const signature =
          await getRevisionSignature(
            activeActor,

            view
          );

        if (
          !closed &&
          signature !== previous
        ) {
          previous = signature;

          writeEvent("change");
        }

      } catch {
        // Disconnect if account authorization changes
        // or the database becomes unavailable.

        close();

        return;
      }

      if (!closed) {
        checkTimer = setTimeout(
          check,

          CHECK_INTERVAL_MS
        );
      }
    }

    checkTimer = setTimeout(
      check,

      CHECK_INTERVAL_MS
    );

    heartbeatTimer = setInterval(
      () => {
        if (
          closed ||
          res.destroyed ||
          res.writableEnded
        ) {
          return;
        }

        if (
          !res.write(
            ": heartbeat\n\n"
          )
        ) {
          close();

          return;
        }

        res.flush?.();
      },

      HEARTBEAT_INTERVAL_MS
    );

    // Force periodic reconnection through the
    // existing secure RMS authentication middleware.

    lifetimeTimer = setTimeout(
      close,

      Math.min(MAX_STREAM_MS, req.auth.expiresAt - Date.now())
    );

  } catch (error) {
    close();

    if (!res.headersSent) {
      return next(error);
    }
  }
}

module.exports = {
  streamUpdates,
};