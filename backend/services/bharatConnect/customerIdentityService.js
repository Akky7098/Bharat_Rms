const {
  Customer,
  Contact,
} = require("./models");

const {
  normalizeCompanyName,
  normalizeEmail,
  emailDomain,
  validEmail,
  objectId,
  serviceError,
  upsertUnique,
  pageSize,
} = require("./helpers");

const {
  requireSuperAdmin,
} = require("./accessService");

const {
  writeAudit,
} = require("./auditService");

const {
  withCustomerIdentityLock,
} = require("./customerIdentityLock");

const { config } = require("./config");

/* =========================================================
   PUBLIC EMAIL DOMAINS
========================================================= */

const PUBLIC_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "rediffmail.com",
  "icloud.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
]);

/* =========================================================
   GSTIN NORMALIZATION
========================================================= */

function normalizeGSTIN(value) {
  const gstin = String(value || "")
    .trim()
    .toUpperCase();

  if (
    !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/
      .test(gstin)
  ) {
    return "";
  }

  return gstin;
}

/* =========================================================
   CREATE CUSTOMER
========================================================= */

async function createCustomer(actor, input) {
  requireSuperAdmin(actor);

  return withCustomerIdentityLock(async () => {
    const companyName = String(
      input.companyName || ""
    ).trim();

    const normalizedCompanyName =
      normalizeCompanyName(companyName);

    if (
      !normalizedCompanyName ||
      companyName.length > 500
    ) {
      throw serviceError(
        400,
        "INVALID_COMPANY_NAME",
        "Valid company name is required"
      );
    }

    const duplicate = await Customer.findOne({
      normalizedCompanyName,

      status: {
        $ne: "merged",
      },
    })
      .select("_id")
      .maxTimeMS(config.mongoTimeoutMs)
      .lean();

    if (duplicate) {
      throw serviceError(
        409,
        "CUSTOMER_REVIEW_REQUIRED",
        "A customer with this name already exists"
      );
    }

    const customer = await Customer.create({
      companyName,

      normalizedCompanyName,

      customerType: "prospect",

      identityStatus: "pending_verification",

      sources: ["manual"],

      createdBy: actor._id,
    });

    await writeAudit({
      actor,

      customerId: customer._id,

      action: "customer_created",

      resourceType: "customer",

      resourceId: customer._id,
    });

    return customer.toObject();
  });
}

/* =========================================================
   ADD CONTACT
========================================================= */

async function addContact(
  actor,
  customerId,
  input
) {
  requireSuperAdmin(actor);

  return withCustomerIdentityLock(async () => {
    const id = objectId(customerId);

    const emailAddress =
      normalizeEmail(input.emailAddress);

    if (!validEmail(emailAddress)) {
      throw serviceError(
        400,
        "INVALID_EMAIL",
        "Invalid customer email address"
      );
    }

    const customer = await Customer.findOne({
      _id: id,

      status: "active",
    })
      .select("_id")
      .maxTimeMS(config.mongoTimeoutMs)
      .lean();

    if (!customer) {
      throw serviceError(
        404,
        "CUSTOMER_NOT_FOUND",
        "Customer not found"
      );
    }

    const contact = await upsertUnique(
      Contact,
      {
        customerId: id,

        emailAddress,
      },
      {
        $set: {
          emailDomain:
            emailDomain(emailAddress),

          updatedBy: actor._id,
        },

        $setOnInsert: {
          customerId: id,

          emailAddress,

          contactName: String(
            input.contactName || ""
          ).slice(0, 300),

          department:
            input.department || "unknown",

          createdBy: actor._id,

          verificationStatus: "unverified",
        },

        $addToSet: {
          sources: "manual",
        },
      }
    );

    await writeAudit({
      actor,

      customerId: id,

      action: "contact_created",

      resourceType: "contact",

      resourceId: contact._id,
    });

    return contact;
  });
}

/* =========================================================
   VERIFY CUSTOMER CONTACT
========================================================= */

async function verifyContact(actor, contactId) {
  requireSuperAdmin(actor);

  return withCustomerIdentityLock(async () => {
    const contact = await Contact.findOne({
      _id: objectId(contactId),

      status: "active",
    });

    if (!contact) {
      throw serviceError(
        404,
        "CONTACT_NOT_FOUND",
        "Customer contact not found"
      );
    }

    const conflict = await Contact.exists({
      _id: {
        $ne: contact._id,
      },

      emailAddress: contact.emailAddress,

      customerId: {
        $ne: contact.customerId,
      },

      verificationStatus: "verified",

      status: "active",
    });

    if (conflict) {
      throw serviceError(
        409,
        "CONTACT_IDENTITY_CONFLICT",
        "This email belongs to another verified customer"
      );
    }

    contact.verificationStatus = "verified";

    contact.verifiedBy = actor._id;

    contact.verifiedAt = new Date();

    await contact.save();

    await writeAudit({
      actor,

      customerId: contact.customerId,

      action: "contact_verified",

      resourceType: "contact",

      resourceId: contact._id,
    });

    return contact.toObject();
  });
}

/* =========================================================
   VERIFY CUSTOMER DOMAIN
========================================================= */

async function verifyDomain(
  actor,
  customerId,
  domain
) {
  requireSuperAdmin(actor);

  return withCustomerIdentityLock(async () => {
    const id = objectId(customerId);

    const value = String(domain || "")
      .trim()
      .toLowerCase();

    if (
      !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value) ||
      PUBLIC_EMAIL_DOMAINS.has(value)
    ) {
      throw serviceError(
        400,
        "INVALID_BUSINESS_DOMAIN",
        "A verified company-specific domain is required"
      );
    }

    const conflictingCustomer =
      await Customer.exists({
        _id: {
          $ne: id,
        },

        status: "active",

        domains: {
          $elemMatch: {
            domain: value,

            verified: true,

            autoMatchEnabled: true,
          },
        },
      });

    if (conflictingCustomer) {
      throw serviceError(
        409,
        "DOMAIN_CONFLICT",
        "This domain is shared by multiple customers"
      );
    }

    const customer = await Customer.findOne({
      _id: id,

      status: "active",
    });

    if (!customer) {
      throw serviceError(
        404,
        "CUSTOMER_NOT_FOUND",
        "Customer not found"
      );
    }

    let entry = customer.domains.find(
      (item) => item.domain === value
    );

    if (!entry) {
      customer.domains.push({
        domain: value,
      });

      entry =
        customer.domains[
          customer.domains.length - 1
        ];
    }

    entry.verified = true;

    entry.autoMatchEnabled = true;

    entry.verifiedBy = actor._id;

    entry.verifiedAt = new Date();

    customer.updatedBy = actor._id;

    await customer.save();

    await writeAudit({
      actor,

      customerId: id,

      action: "customer_updated",

      resourceType: "customer",

      resourceId: id,
    });

    return customer.toObject();
  });
}

/* =========================================================
   CUSTOMER CONTACT LIST
========================================================= */

async function listContacts(
  actor,
  customerId,
  limit
) {
  requireSuperAdmin(actor);

  return Contact.find({
    customerId: objectId(customerId),

    status: "active",
  })
    .sort({
      isPrimaryContact: -1,

      _id: 1,
    })
    .limit(pageSize(limit))
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();
}

module.exports = {
  PUBLIC_EMAIL_DOMAINS,

  normalizeGSTIN,

  createCustomer,

  addContact,

  verifyContact,

  verifyDomain,

  listContacts,
};