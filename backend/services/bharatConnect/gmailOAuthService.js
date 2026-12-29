const crypto = require("node:crypto");
const { google } = require("googleapis");

const {
  Account,
  OAuthState,
  Sync,
  User,
} = require("./models");

const {
  config,
  getGoogleConfig,
} = require("./config");

const {
  createOAuthClient,
  gmailRequestOptions,
} = require("./gmailClientService");

const {
  encrypt,
  decrypt,
  tokenContext,
} = require("./encryptionService");

const {
  serviceError,
  objectId,
  sha256,
  normalizeEmail,
  upsertUnique,
} = require("./helpers");

const {
  requireSuperAdmin,
} = require("./accessService");

const {
  writeAudit,
} = require("./auditService");

const {
  isUserActive,
} = require("../../util/userAccountStatus");
/* =========================================================
   INDEPENDENT EMAIL SENDING CONTROL

   Gmail account approval and synchronization do not
   automatically authorize outbound sending unless
   sending is explicitly enabled.
========================================================= */

const isEmailSendingEnabled = () => {
  return (
    process.env.BHARAT_CONNECT_SEND_ENABLED === "true"
  );
};

/* =========================================================
   CREATE GOOGLE AUTHORIZATION URL
========================================================= */

async function createAuthorizationUrl(
  actor,
  consentAccepted
) {
  if (consentAccepted !== true) {
    throw serviceError(
      400,
      "CONSENT_REQUIRED",
      "Gmail synchronization consent is required"
    );
  }

  const oauth = createOAuthClient();

  const state = crypto
    .randomBytes(32)
    .toString("base64url");

  const verifier = crypto
    .randomBytes(48)
    .toString("base64url");

  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");

  const stateHash = sha256(state);

  await OAuthState.create({
    stateHash,

    userId: actor._id,

    verifierEncrypted: encrypt(
      verifier,
      `oauth-state:${stateHash}:${actor._id}`
    ),

    expiresAt: new Date(
      Date.now() +
      config.oauthStateLifetimeMs
    ),
  });

  const authorizationUrl =
    oauth.generateAuthUrl({
      access_type: "offline",

      prompt: "consent select_account",

      scope: config.scopes,

      state,

      code_challenge: challenge,

      code_challenge_method: "S256",

      login_hint: actor.email,

      include_granted_scopes: false,
    });

  return { authorizationUrl };
}

/* =========================================================
   COMPLETE GOOGLE AUTHORIZATION
========================================================= */

async function completeAuthorization(
  actor,
  { code, state }
) {
  if (
    typeof code !== "string" ||
    typeof state !== "string" ||
    code.length > 4096 ||
    state.length > 128
  ) {
    throw serviceError(
      400,
      "INVALID_OAUTH_CALLBACK",
      "Invalid authorization response"
    );
  }

  const stateHash = sha256(state);

  /* =======================================================
     ATOMIC OAUTH STATE CONSUMPTION

     OAuth state can only be used once.
  ======================================================= */

  const savedState =
    await OAuthState.findOneAndDelete({
      stateHash,

      userId: objectId(actor._id),

      expiresAt: {
        $gt: new Date(),
      },
    })
      .select("+verifierEncrypted")
      .lean();

  if (!savedState) {
    throw serviceError(
      400,
      "OAUTH_STATE_EXPIRED",
      "Authorization expired. Connect Gmail again"
    );
  }

  const codeVerifier = decrypt(
    savedState.verifierEncrypted,
    `oauth-state:${stateHash}:${actor._id}`
  );

  const oauth = createOAuthClient();

  const { tokens } = await oauth.getToken({
    code,
    codeVerifier,
  });

  if (
    !tokens.access_token ||
    !tokens.id_token
  ) {
    throw serviceError(
      400,
      "INVALID_GOOGLE_AUTHORIZATION",
      "Google authorization is incomplete"
    );
  }

  /* =======================================================
     VERIFY GOOGLE IDENTITY
  ======================================================= */

  const ticket = await oauth.verifyIdToken({
    idToken: tokens.id_token,

    audience: getGoogleConfig().clientId,
  });

  const identity = ticket.getPayload();

  if (
    !identity?.sub ||
    !identity.email ||
    identity.email_verified !== true
  ) {
    throw serviceError(
      403,
      "GOOGLE_IDENTITY_NOT_VERIFIED",
      "Google identity could not be verified"
    );
  }

  oauth.setCredentials(tokens);

  const tokenInfo =
    await oauth.getTokenInfo(
      tokens.access_token
    );

  const scopes = tokenInfo.scopes || [];

  const requiredScopes = [
    "https://www.googleapis.com/auth/gmail.readonly",
    ...(isEmailSendingEnabled() ? ["https://www.googleapis.com/auth/gmail.send"] : []),
  ];

  if (
    !requiredScopes.every(
      (scope) => scopes.includes(scope)
    )
  ) {
    throw serviceError(
      403,
      "GMAIL_PERMISSION_MISSING",
      "Required Gmail permissions were not granted"
    );
  }

  /* =======================================================
     GET GMAIL PROFILE
  ======================================================= */

  const gmail = google.gmail({
    version: "v1",
    auth: oauth,
  });

  const { data: profile } =
    await gmail.users.getProfile(
      { userId: "me" },
      gmailRequestOptions
    );

  const emailAddress = normalizeEmail(
    profile.emailAddress
  );

  /* =======================================================
     VERIFY ACCOUNT OWNERSHIP

     Gmail address must match the RMS employee email.
  ======================================================= */

  if (
    emailAddress !== normalizeEmail(actor.email) ||
    emailAddress !== normalizeEmail(identity.email)
  ) {
    throw serviceError(
      403,
      "GMAIL_ACCOUNT_MISMATCH",
      "The Gmail account must match your RMS email"
    );
  }

  let account = await Account.findOne({
    provider: "gmail",

    googleAccountId: identity.sub,
  }).select("+refreshTokenEncrypted");

  if (
    account &&
    String(account.userId) !== String(actor._id)
  ) {
    throw serviceError(
      409,
      "GMAIL_ACCOUNT_ALREADY_LINKED",
      "This Gmail account is already linked"
    );
  }

  if (account?.connectionStatus === "disabled") {
    throw serviceError(
      403,
      "GMAIL_ACCOUNT_DISABLED",
      "Contact the administrator"
    );
  }

  /* =======================================================
     CREATE NEW GMAIL ACCOUNT
  ======================================================= */

  if (!account) {
    account = new Account({
      userId: actor._id,

      provider: "gmail",

      googleAccountId: identity.sub,

      emailAddress,

      displayName: actor.name || "",

      businessUseApproved: false,

      syncEnabled: false,

      sendEnabled: false,
    });
  }

  /* =======================================================
     VALIDATE REFRESH TOKEN
  ======================================================= */

  if (
    !tokens.refresh_token &&
    !account.refreshTokenEncrypted
  ) {
    throw serviceError(
      400,
      "REFRESH_TOKEN_MISSING",
      "Reconnect Gmail and grant offline access"
    );
  }

  /* =======================================================
     ENCRYPT GMAIL TOKENS
  ======================================================= */

  if (tokens.refresh_token) {
    account.refreshTokenEncrypted = encrypt(
      tokens.refresh_token,

      tokenContext(
        account._id,
        "refresh"
      )
    );
  }

  account.accessTokenEncrypted = encrypt(
    tokens.access_token,

    tokenContext(
      account._id,
      "access"
    )
  );

  account.accessTokenExpiresAt = new Date(
    tokens.expiry_date ||
    Date.now() + 50 * 60 * 1000
  );

  account.grantedScopes = scopes;

  account.connectionStatus = "connected";

  account.connectedAt = new Date();

  account.disconnectedAt = undefined;

  account.consentRecordedAt = new Date();

  account.consentVersion = "bharat-connect-v1";

  account.lastErrorCode = "";

  /* =======================================================
     ACCOUNT PERMISSIONS

     Synchronization requires business approval.

     Sending requires business approval AND the
     independent backend sending configuration.
  ======================================================= */

  account.syncEnabled =
    account.businessUseApproved === true;

  account.sendEnabled =
    account.businessUseApproved === true &&
    isEmailSendingEnabled();

  await account.save();

  /* =======================================================
     INITIALIZE SYNCHRONIZATION STATE
  ======================================================= */

  await upsertUnique(
    Sync,

    {
      accountId: account._id,
    },

    {
      $set: {
        syncStatus: account.syncEnabled
          ? "idle"
          : "paused",

        nextSyncAt: new Date(),
      },

      $setOnInsert: {
        accountId: account._id,
      },
    }
  );

  /* =======================================================
     AUDIT ACCOUNT CONNECTION
  ======================================================= */

  await writeAudit({
    actor,

    accountId: account._id,

    action: "account_connected",

    resourceType: "account",

    resourceId: account._id,
  });

  return account.toJSON();
}

/* =========================================================
   APPROVE BUSINESS GMAIL ACCOUNT

   Super Admin only.

   Approval enables synchronization.

   Sending remains disabled unless separately enabled
   in the backend environment.
========================================================= */

async function approveAccount(
  actor,
  accountId
) {
  requireSuperAdmin(actor);

  const account = await Account.findOne({
    _id: objectId(accountId),

    connectionStatus: "connected",

    consentRecordedAt: {
      $type: "date",
    },
  });

  if (!account) {
    throw serviceError(
      404,
      "GMAIL_ACCOUNT_NOT_FOUND",
      "Connected account not found"
    );
  }

  /* =======================================================
     VERIFY ACTIVE ACCOUNT OWNER
  ======================================================= */

  /* =======================================================
   VERIFY ACTIVE ACCOUNT OWNER

   Reuse existing Bharat RMS account-status validation
   for compatibility with existing and legacy users.
======================================================= */

const owner = await User.findById(
  account.userId
)
  .select("_id status")
  .lean();

if (!owner || !isUserActive(owner)) {
  throw serviceError(
    409,
    "ACCOUNT_OWNER_INACTIVE",
    "Account owner is inactive"
  );
}

  /* =======================================================
     RECORD BUSINESS APPROVAL
  ======================================================= */

  account.businessUseApproved = true;

  account.approvedBy = actor._id;

  account.approvedAt = new Date();

  /* =======================================================
     ENABLE EMAIL SYNCHRONIZATION
  ======================================================= */

  account.syncEnabled = true;

  /* =======================================================
     INDEPENDENT EMAIL SENDING PERMISSION
  ======================================================= */

  account.sendEnabled =
    isEmailSendingEnabled();

  await account.save();

  /* =======================================================
     SCHEDULE ACCOUNT SYNCHRONIZATION
  ======================================================= */

  await upsertUnique(
    Sync,

    {
      accountId: account._id,
    },

    {
      $set: {
        syncStatus: "idle",

        nextSyncAt: new Date(),
      },

      $setOnInsert: {
        accountId: account._id,
      },
    }
  );

  /* =======================================================
     AUDIT ACCOUNT APPROVAL
  ======================================================= */

  await writeAudit({
    actor,

    accountId: account._id,

    action: "account_approved",

    resourceType: "account",

    resourceId: account._id,
  });

  return account.toJSON();
}

/* =========================================================
   LIST GMAIL ACCOUNTS

   Employees => own accounts
   Super Admin => all accounts
========================================================= */

async function listAccounts(actor) {
  const filter =
    actor.role === "super_admin"
      ? {}
      : {
          userId: actor._id,
        };

  return Account.find(filter)
    .select(
      "userId emailAddress displayName " +
      "connectionStatus syncEnabled sendEnabled " +
      "businessUseApproved connectedAt lastSuccessfulSyncAt"
    )
    .sort({
      emailAddress: 1,
    })
    .lean();
}

/* =========================================================
   DISCONNECT GMAIL ACCOUNT

   Preserves existing employee ownership restrictions.
========================================================= */

async function disconnectAccount(
  actor,
  accountId
) {
  const filter = {
    _id: objectId(accountId),

    userId: actor._id,
  };

  const account =
    await Account.findOneAndUpdate(
      filter,

      {
        $set: {
          syncEnabled: false,

          sendEnabled: false,

          businessUseApproved: false,

          connectionStatus: "disconnected",

          disconnectedAt: new Date(),
        },

        $unset: {
          accessTokenEncrypted: 1,

          refreshTokenEncrypted: 1,

          accessTokenExpiresAt: 1,
        },
      },

      {
        returnDocument: "after",
      }
    );

  if (!account) {
    throw serviceError(
      404,
      "GMAIL_ACCOUNT_NOT_FOUND",
      "Gmail account not found"
    );
  }

  await Sync.updateOne(
    {
      accountId: account._id,
    },

    {
      $set: {
        syncStatus: "paused",
      },
      $inc: { lockVersion: 1 },
    }
  );

  await writeAudit({
    actor,

    accountId: account._id,

    action: "account_disconnected",

    resourceType: "account",

    resourceId: account._id,
  });

  return {
    disconnected: true,
  };
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
  createAuthorizationUrl,

  completeAuthorization,

  approveAccount,

  listAccounts,

  disconnectAccount,
};