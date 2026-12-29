const syncControl = require("../../services/bharatConnect/syncControlService");
const gmailOAuthService = require(
  "../../services/bharatConnect/gmailOAuthService"
);

const {
  asyncHandler,
  success,
  body,
  id,
  string,
  runLimited,
} = require("./controllerUtils");

/* =========================================================
   SAFE ACCOUNT RESPONSE

   Explicitly select fields that can be sent
   to the frontend.
========================================================= */

function publicAccount(account) {
  return {
    _id: account._id,

    userId: account.userId,

    emailAddress:
      account.emailAddress,

    displayName:
      account.displayName,

    connectionStatus:
      account.connectionStatus,

    businessUseApproved:
      account.businessUseApproved,

    syncEnabled:
      account.syncEnabled,

    sendEnabled:
      account.sendEnabled,

    connectedAt:
      account.connectedAt,

    lastSuccessfulSyncAt:
      account.lastSuccessfulSyncAt,
  };
}

/* =========================================================
   GET CONNECTED ACCOUNTS

   User / Admin => own accounts
   Super Admin => all connected accounts
========================================================= */

const listAccounts = asyncHandler(
  async (req, res) => {
    const accounts =
      await gmailOAuthService.listAccounts(
        req.bharatActor
      );

    return success(
      req,
      res,

      await syncControl.progressFor(accounts.map(publicAccount))
    );
  }
);

/* =========================================================
   START GOOGLE OAUTH
========================================================= */

const startOAuth = asyncHandler(
  async (req, res) => {
    const input = body(req);

    const result = await runLimited(
      "oauth",

      2,

      () =>
        gmailOAuthService.createAuthorizationUrl(
          req.bharatActor,

          input.consentAccepted === true
        )
    );

    return success(
      req,
      res,
      result
    );
  }
);

/* =========================================================
   COMPLETE GOOGLE OAUTH

   Must be called by the same authenticated
   RMS user who started the authorization.
========================================================= */

const completeOAuth = asyncHandler(
  async (req, res) => {
    const input = body(req);

    const payload = {
      code: string(
        input.code,

        "code",

        {
          required: true,
          max: 4096,
          trim: false,
        }
      ),

      state: string(
        input.state,

        "state",

        {
          required: true,
          max: 128,
          trim: false,
        }
      ),
    };

    const account = await runLimited(
      "oauth",

      2,

      () =>
        gmailOAuthService.completeAuthorization(
          req.bharatActor,

          payload
        )
    );

    return success(
      req,
      res,

      {
        account:
          publicAccount(account),

        message:
          account.businessUseApproved
            ? "Gmail connected successfully"
            : "Gmail connected. Waiting for business account approval.",
      },

      201
    );
  }
);

/* =========================================================
   APPROVE BUSINESS GMAIL ACCOUNT

   Super Admin only.
========================================================= */

const approveAccount = asyncHandler(
  async (req, res) => {
    const accountId = id(
      req.params.accountId,

      "accountId"
    );

    const account =
      await gmailOAuthService.approveAccount(
        req.bharatActor,

        accountId
      );

    return success(
      req,
      res,

      {
        account:
          publicAccount(account),

        message:
          "Business Gmail account approved",
      }
    );
  }
);

/* =========================================================
   DISCONNECT GMAIL ACCOUNT

   The employee can disconnect only their
   own Gmail account.
========================================================= */

const disconnectAccount = asyncHandler(
  async (req, res) => {
    const accountId = id(
      req.params.accountId,

      "accountId"
    );

    const result =
      await gmailOAuthService.disconnectAccount(
        req.bharatActor,

        accountId
      );

    return success(
      req,
      res,

      {
        ...result,

        message:
          "Gmail account disconnected",
      }
    );
  }
);

const setSyncPaused = asyncHandler(async (req, res) => {
  const input = body(req);
  if (typeof input.paused !== "boolean") {
    const { serviceError } = require("../../services/bharatConnect/helpers");
    throw serviceError(400, "INVALID_PAUSE", "paused must be a boolean.");
  }
  return success(req, res, await syncControl.setPaused(req.bharatActor, id(req.params.accountId, "accountId"), input.paused));
});

module.exports = {
  setSyncPaused,
  listAccounts,
  startOAuth,
  completeOAuth,
  approveAccount,
  disconnectAccount,
};