const { google } = require("googleapis");
const { OAuth2Client } = require("google-auth-library");

const { Account } = require("./models");

const {
  config,
  getGoogleConfig,
} = require("./config");

const {
  encrypt,
  decrypt,
  tokenContext,
} = require("./encryptionService");

const {
  serviceError,
  isAuthorizationError,
} = require("./helpers");

function createOAuthClient() {
  const {
    clientId,
    clientSecret,
    redirectUri,
  } = getGoogleConfig();

  return new OAuth2Client(
    clientId,
    clientSecret,
    redirectUri
  );
}

async function markReauthorizationRequired(accountId) {
  await Account.updateOne(
    {
      _id: accountId,
      connectionStatus: "connected",
    },
    {
      $set: {
        connectionStatus: "reauthorization_required",
        lastErrorCode: "GMAIL_REAUTHORIZATION_REQUIRED",
      },
    }
  );
}

async function getGmailClient(accountId) {
  const account = await Account.findOne({
    _id: accountId,
    connectionStatus: "connected",
    businessUseApproved: true,
  })
    .select(
      "+accessTokenEncrypted +refreshTokenEncrypted"
    )
    .lean();

  if (
    !account ||
    !account.refreshTokenEncrypted
  ) {
    throw serviceError(
      403,
      "GMAIL_NOT_CONNECTED",
      "Gmail account is unavailable"
    );
  }

  const oauth = createOAuthClient();

  const credentials = {
    refresh_token: decrypt(
      account.refreshTokenEncrypted,
      tokenContext(account._id, "refresh")
    ),
  };

  if (
    account.accessTokenEncrypted &&
    account.accessTokenExpiresAt
  ) {
    credentials.access_token = decrypt(
      account.accessTokenEncrypted,
      tokenContext(account._id, "access")
    );

    credentials.expiry_date =
      new Date(
        account.accessTokenExpiresAt
      ).getTime();
  }

  oauth.setCredentials(credentials);

  let refreshedTokens = null;

  oauth.on("tokens", (tokens) => {
    refreshedTokens = tokens;
  });

  try {
    const response = await oauth.getAccessToken();

    const accessToken = response.token;

    if (!accessToken) {
      throw new Error(
        "Google did not return an access token"
      );
    }

    if (
      refreshedTokens?.access_token ||
      refreshedTokens?.refresh_token
    ) {
      const update = {
        lastTokenRefreshAt: new Date(),
      };

      if (refreshedTokens.access_token) {
        update.accessTokenEncrypted = encrypt(
          refreshedTokens.access_token,
          tokenContext(account._id, "access")
        );

        update.accessTokenExpiresAt =
          new Date(
            refreshedTokens.expiry_date ||
            Date.now() + 50 * 60 * 1000
          );
      }

      if (refreshedTokens.refresh_token) {
        update.refreshTokenEncrypted = encrypt(
          refreshedTokens.refresh_token,
          tokenContext(account._id, "refresh")
        );
      }

      await Account.updateOne(
        {
          _id: account._id,
          connectionStatus: "connected",
          businessUseApproved: true,
        },
        {
          $set: update,
        }
      );
    }

    /*
      Use an access-token-only client for Gmail requests.
      Refresh is handled explicitly above.
    */

    const requestAuth = createOAuthClient();

    requestAuth.setCredentials({
      access_token: accessToken,
    });

    return {
      gmail: google.gmail({
        version: "v1",
        auth: requestAuth,
      }),

      account: {
        _id: account._id,
        userId: account.userId,
        emailAddress: account.emailAddress,
        sendEnabled: account.sendEnabled,
        syncEnabled: account.syncEnabled,
      },
    };
  } catch (error) {
    if (isAuthorizationError(error)) {
      await markReauthorizationRequired(
        account._id
      );
    }

    throw error;
  }
}

const gmailRequestOptions = {
  timeout: config.requestTimeoutMs,
  retry: false,
};

module.exports = {
  createOAuthClient,
  getGmailClient,
  gmailRequestOptions,
  markReauthorizationRequired,
};