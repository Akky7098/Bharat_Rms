const crypto = require("node:crypto");

function getKey(version = 1) {
  const encoded =
    process.env[
      `BHARAT_CONNECT_ENCRYPTION_KEY_V${version}`
    ];

  if (!encoded) {
    throw new Error(
      `Missing Bharat Connect encryption key V${version}`
    );
  }

  const key = Buffer.from(encoded, "base64");

  if (key.length !== 32) {
    throw new Error(
      "Bharat Connect encryption key must contain 32 bytes"
    );
  }

  return key;
}

function encrypt(value, context) {
  const keyVersion = 1;
  const key = getKey(keyVersion);

  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    key,
    iv
  );

  cipher.setAAD(
    Buffer.from(String(context), "utf8")
  );

  const ciphertext = Buffer.concat([
    cipher.update(String(value), "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher
      .getAuthTag()
      .toString("base64"),
    keyVersion,
  };
}

function decrypt(encrypted, context) {
  if (!encrypted) {
    throw new Error("Missing encrypted value");
  }

  const key = getKey(encrypted.keyVersion);

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(encrypted.iv, "base64")
  );

  decipher.setAAD(
    Buffer.from(String(context), "utf8")
  );

  decipher.setAuthTag(
    Buffer.from(encrypted.authTag, "base64")
  );

  return Buffer.concat([
    decipher.update(
      Buffer.from(encrypted.ciphertext, "base64")
    ),
    decipher.final(),
  ]).toString("utf8");
}

function tokenContext(accountId, tokenType) {
  return `bharat-connect:${accountId}:${tokenType}`;
}

module.exports = {
  encrypt,
  decrypt,
  tokenContext,
};