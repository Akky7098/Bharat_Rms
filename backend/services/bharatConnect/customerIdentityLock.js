"use strict";

const crypto = require("node:crypto");

const { Customer } = require("./models");

const { serviceError } = require("./helpers");

const LOCK_COLLECTION =
  "bharat_connect_identity_locks";

const LOCK_ID =
  "customer_master_write";

/* =========================================================
   DATABASE-LEVEL CUSTOMER IDENTITY LOCK
========================================================= */

async function withCustomerIdentityLock(handler) {
  const collection = Customer.db.collection(
    LOCK_COLLECTION
  );

  const owner = crypto.randomUUID();

  try {
    await collection.insertOne({
      _id: LOCK_ID,

      owner,

      acquiredAt: new Date(),
    });

  } catch (error) {
    if (error.code === 11000) {
      throw serviceError(
        409,
        "CUSTOMER_IMPORT_BUSY",
        "Another customer identity operation is running. Please try again."
      );
    }

    throw error;
  }

  try {
    return await handler();

  } finally {
    try {
      await collection.deleteOne({
        _id: LOCK_ID,

        owner,
      });

    } catch (error) {
      console.error(
        "[BHARAT CONNECT] Customer identity lock release failed"
      );
    }
  }
}

module.exports = {
  withCustomerIdentityLock,
};