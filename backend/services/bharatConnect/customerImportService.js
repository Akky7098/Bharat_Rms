"use strict";

const Enquiry = require("../../model/enquiryModel");
const SalesOrder = require("../../model/salesOrderModel");
const ColdCall = require("../../model/coldCallModel");

const {
  Customer,
  Contact,
  BusinessLink,
} = require("./models");

const {
  normalizeCompanyName,
  normalizeEmail,
  validEmail,
  emailDomain,
  objectId,
  serviceError,
  upsertUnique,
} = require("./helpers");

const {
  normalizeGSTIN,
} = require("./customerIdentityService");

const {
  requireSuperAdmin,
} = require("./accessService");

const {
  withCustomerIdentityLock,
} = require("./customerIdentityLock");

const { config } = require("./config");

/* =========================================================
   IMPORT PERFORMANCE LIMITS
========================================================= */

const importedBatchSize = Number(
  process.env.BHARAT_CONNECT_CUSTOMER_IMPORT_BATCH_SIZE || 10
);

const MAX_IMPORT_BATCH_SIZE =
  Number.isInteger(importedBatchSize) &&
  importedBatchSize > 0
    ? Math.min(importedBatchSize, 25)
    : 10;

/* =========================================================
   EXISTING ERP DATA SOURCES
========================================================= */

const SOURCES = {
  sales_order: {
    Model: SalesOrder,

    recordModel: "SalesOrderForm",

    fields:
      "companyName companyAddress gstinNumber " +
      "contactPersonName contactPersonNumber " +
      "contactPersonEmail salesPersonId salesOrderNo",

    transform(record) {
      return {
        companyName: record.companyName,

        contactName: record.contactPersonName,

        email: record.contactPersonEmail,

        phone: record.contactPersonNumber,

        address: record.companyAddress,

        gstin: record.gstinNumber,

        salesPersonId: record.salesPersonId,

        recordNumber: record.salesOrderNo,
      };
    },
  },

  enquiry: {
    Model: Enquiry,

    recordModel: "Enquiry",

    fields:
      "companyName customerName customerContactNo " +
      "customerEmailId customerAddress salesPersonId " +
      "enquiryNumber",

    transform(record) {
      return {
        companyName: record.companyName,

        contactName: record.customerName,

        email: record.customerEmailId,

        phone: record.customerContactNo,

        address: record.customerAddress,

        salesPersonId: record.salesPersonId,

        recordNumber: record.enquiryNumber,
      };
    },
  },

  cold_call: {
    Model: ColdCall,

    recordModel: "ColdCall",

    fields:
      "companyName contactPersonName " +
      "contactPersonNumber salesPersonId",

    transform(record) {
      return {
        companyName: record.companyName,

        contactName: record.contactPersonName,

        phone: record.contactPersonNumber,

        salesPersonId: record.salesPersonId,
      };
    },
  },
};

/* =========================================================
   SAFE CUSTOMER DATA NORMALIZATION
========================================================= */

function cleanInput(input) {
  return {
    ...input,

    companyName: String(
      input.companyName || ""
    ).trim(),

    contactName: String(
      input.contactName || ""
    ).trim().slice(0, 300),

    email: normalizeEmail(input.email),

    phone: String(
      input.phone || ""
    ).trim(),

    address:
      typeof input.address === "string"
        ? input.address.trim()
        : "",

    gstin: normalizeGSTIN(input.gstin),

    recordNumber: String(
      input.recordNumber || ""
    ),
  };
}

/* =========================================================
   REVIEW RESULT
========================================================= */

function review(reason) {
  return {
    mode: "review",

    reason,
  };
}

/* =========================================================
   CHECK CUSTOMER NAME
========================================================= */

function matchesCompanyName(
  customer,
  normalizedName
) {
  const names = [
    customer.normalizedCompanyName,

    ...(
      customer.companyAliases || []
    ).map(normalizeCompanyName),
  ];

  return names.includes(normalizedName);
}

/* =========================================================
   CUSTOMER IDENTITY RESOLUTION
========================================================= */

async function resolveCustomer(input) {
  const normalizedCompanyName =
    normalizeCompanyName(
      input.companyName
    );

  const gstin = input.gstin;

  const email = input.email;

  if (
    !normalizedCompanyName ||
    input.companyName.length > 500
  ) {
    return review(
      "INVALID_COMPANY_NAME"
    );
  }

  const candidates = new Map();

  /* =======================================================
     MATCH GSTIN
  ======================================================= */

  if (gstin) {
    const gstinMatches =
      await Customer.find({
        gstinNumbers: gstin,
      })
        .limit(2)
        .maxTimeMS(config.mongoTimeoutMs)
        .lean();

    if (gstinMatches.length > 1) {
      return review(
        "MULTIPLE_GSTIN_MATCHES"
      );
    }

    if (gstinMatches.length === 1) {
      const customer = gstinMatches[0];

      if (customer.status !== "active") {
        return review(
          "CUSTOMER_NOT_ACTIVE"
        );
      }

      if (
        !matchesCompanyName(
          customer,
          normalizedCompanyName
        )
      ) {
        return review(
          "GSTIN_COMPANY_NAME_CONFLICT"
        );
      }

      candidates.set(
        String(customer._id),
        customer
      );
    }
  }

  /* =======================================================
     MATCH EXACT EMAIL ADDRESS
  ======================================================= */

  if (validEmail(email)) {
    const contacts = await Contact.find({
      emailAddress: email,

      status: "active",

      verificationStatus: "verified",
    })
      .select("customerId")
      .limit(11)
      .maxTimeMS(config.mongoTimeoutMs)
      .lean();

    if (contacts.length > 10) {
      return review(
        "MULTIPLE_EMAIL_MATCHES"
      );
    }

    const customerIds = [
      ...new Set(
        contacts.map((contact) =>
          String(contact.customerId)
        )
      ),
    ];

    if (customerIds.length > 1) {
      return review(
        "MULTIPLE_EMAIL_MATCHES"
      );
    }

    if (customerIds.length === 1) {
      const customer =
        await Customer.findById(
          customerIds[0]
        )
          .maxTimeMS(config.mongoTimeoutMs)
          .lean();

      if (
        !customer ||
        customer.status !== "active"
      ) {
        return review(
          "CUSTOMER_NOT_ACTIVE"
        );
      }

      if (
        !matchesCompanyName(
          customer,
          normalizedCompanyName
        )
      ) {
        return review(
          "EMAIL_COMPANY_NAME_CONFLICT"
        );
      }

      candidates.set(
        String(customer._id),
        customer
      );
    }
  }

  /* =======================================================
     COMPARE GSTIN AND EMAIL EVIDENCE
  ======================================================= */

  if (candidates.size > 1) {
    return review(
      "GSTIN_EMAIL_IDENTITY_CONFLICT"
    );
  }

  if (candidates.size === 1) {
    const customer =
      [...candidates.values()][0];

    const existingGSTINs =
      customer.gstinNumbers || [];

    if (
      gstin &&
      existingGSTINs.length > 0 &&
      !existingGSTINs.includes(gstin)
    ) {
      return review(
        "DIFFERENT_GSTIN_REQUIRES_REVIEW"
      );
    }

    return {
      mode: "existing",

      customer,
    };
  }

  /* =======================================================
     SAME NAME WITHOUT STRONG SUPPORTING EVIDENCE

     Never create another customer automatically.
     Never merge based only on company name.
  ======================================================= */

  const nameMatch =
    await Customer.exists({
      normalizedCompanyName,
    }).maxTimeMS(config.mongoTimeoutMs);

  if (nameMatch) {
    return review(
      "COMPANY_NAME_REQUIRES_REVIEW"
    );
  }

  return {
    mode: "create",
  };
}

/* =========================================================
   SAVE CUSTOMER AND ERP REFERENCE

   Original ERP records are never modified.
========================================================= */

async function persistRecord(
  actor,
  sourceName,
  source,
  record,
  input,
  resolution
) {
  let customer = resolution.customer;

  const gstin = input.gstin;

  const email = input.email;

  /* =======================================================
     NEW CUSTOMER
  ======================================================= */

  if (resolution.mode === "create") {
    customer = await Customer.create({
      companyName: input.companyName,

      normalizedCompanyName:
        normalizeCompanyName(
          input.companyName
        ),

      gstinNumbers:
        gstin ? [gstin] : [],

      addresses: input.address
        ? [
            {
              address: input.address,

              gstin: gstin || undefined,

              addressType: "office",
            },
          ]
        : [],

      customerType:
        sourceName === "sales_order"
          ? "existing"
          : "prospect",

      sources: [sourceName],

      primarySalesPersonId:
        input.salesPersonId || null,

      assignedSalesPersonIds:
        input.salesPersonId
          ? [input.salesPersonId]
          : [],

      identityStatus:
        "pending_verification",

      createdBy: actor._id,
    });

  } else {

    /* =====================================================
       EXISTING CUSTOMER

       Append information without replacing
       existing names, contacts or addresses.
    ===================================================== */

    const addToSet = {
      sources: sourceName,
    };

    if (input.salesPersonId) {
      addToSet.assignedSalesPersonIds =
        input.salesPersonId;
    }

    if (gstin) {
      addToSet.gstinNumbers = gstin;
    }

    if (input.address) {
      addToSet.addresses = {
        address: input.address,

        ...(gstin
          ? { gstin }
          : {}),

        addressType: "office",
      };
    }

    const update = {
      $addToSet: addToSet,
    };

    /*
      Sales order provides evidence that a
      prospect has become an existing customer.

      Never downgrade an existing customer.
    */

    if (
      sourceName === "sales_order" &&
      customer.customerType === "prospect"
    ) {
      update.$set = {
        customerType: "existing",
      };
    }

    await Customer.updateOne(
      {
        _id: customer._id,

        status: "active",
      },
      update
    );
  }

  /* =======================================================
     IMPORT CUSTOMER EMAIL CONTACT

     No automatic verification or overwriting
     of existing contact names or departments.
  ======================================================= */

  if (validEmail(email)) {
    const update = {
      $max: {
        lastSeenAt: new Date(),
      },

      $setOnInsert: {
        customerId: customer._id,

        emailAddress: email,

        emailDomain: emailDomain(email),

        contactName:
          input.contactName || "",

        verificationStatus:
          "unverified",

        firstSeenAt: new Date(),

        createdBy: actor._id,
      },

      $addToSet: {
        sources: sourceName,
      },
    };

    if (input.phone) {
      update.$addToSet.phoneNumbers =
        input.phone;
    }

    await upsertUnique(
      Contact,
      {
        customerId: customer._id,

        emailAddress: email,
      },
      update
    );
  }

  /* =======================================================
     ERP RECORD LINK
  ======================================================= */

  await upsertUnique(
    BusinessLink,
    {
      customerId: customer._id,

      recordModel: source.recordModel,

      recordId: record._id,

      mailboxId: null,
    },
    {
      $setOnInsert: {
        customerId: customer._id,

        recordModel: source.recordModel,

        recordId: record._id,

        recordNumber:
          input.recordNumber || "",

        salesPersonId:
          input.salesPersonId || null,

        mailboxId: null,

        linkSource:
          "historical_import",

        matchStatus: "confirmed",

        confidenceScore: 100,

        linkedBy: actor._id,

        linkedAt: new Date(),
      },
    }
  );

  return customer._id;
}

/* =========================================================
   PROCESS ONE CONTROLLED ERP BATCH
========================================================= */

async function processBatch(
  actor,
  sourceName,
  {
    afterId = null,

    limit = MAX_IMPORT_BATCH_SIZE,

    dryRun = true,
  }
) {
  const source = SOURCES[sourceName];

  const requestedLimit = Number(limit);

  const batchSize = Math.min(
    MAX_IMPORT_BATCH_SIZE,

    Number.isInteger(requestedLimit) &&
    requestedLimit > 0
      ? requestedLimit
      : MAX_IMPORT_BATCH_SIZE
  );

  const filter = {};

  if (afterId) {
    filter._id = {
      $gt: objectId(afterId),
    };
  }

  /*
    Preserve existing active sales order filter.
  */

  if (sourceName === "sales_order") {
    filter.isActive = {
      $ne: false,
    };
  }

  const records = await source.Model.find(
    filter
  )
    .select(
      source.fields
    )
    .sort({
      _id: 1,
    })
    .limit(batchSize + 1)
    .maxTimeMS(config.mongoTimeoutMs)
    .lean();

  const hasMore =
    records.length > batchSize;

  const batch = records.slice(
    0,
    batchSize
  );

  const results = [];

  /*
    Process sequentially.

    Every new record is resolved against
    customer records already imported.
  */

  for (const record of batch) {
    const existing =
      await BusinessLink.exists({
        recordModel: source.recordModel,

        recordId: record._id,

        mailboxId: null,

        matchStatus: "confirmed",
      }).maxTimeMS(config.mongoTimeoutMs);

    const input = cleanInput(
      source.transform(record)
    );

    if (existing) {
      results.push({
        recordId: record._id,

        companyName: input.companyName,

        status: "already_imported",
      });

      continue;
    }

    const resolution =
      await resolveCustomer(input);

    const result = {
      recordId: record._id,

      companyName: input.companyName,

      status: resolution.mode,

      reason:
        resolution.reason || "",
    };

    /*
      Dry run never writes customer,
      contact or ERP link records.
    */

    if (
      dryRun !== true &&
      resolution.mode !== "review"
    ) {
      result.customerId =
        await persistRecord(
          actor,

          sourceName,

          source,

          record,

          input,

          resolution
        );
    }

    results.push(result);
  }

  const last = batch[
    batch.length - 1
  ];

  return {
    source: sourceName,

    dryRun,

    processed: batch.length,

    results,

    nextAfterId:
      hasMore && last
        ? last._id
        : null,
  };
}

/* =========================================================
   PUBLIC IMPORT ENTRY POINT
========================================================= */

async function importCustomerBatch(
  actor,
  {
    source: sourceName,

    afterId = null,

    limit = MAX_IMPORT_BATCH_SIZE,

    dryRun = true,
  } = {}
) {
  requireSuperAdmin(actor);

  if (
    !Object.prototype.hasOwnProperty.call(
      SOURCES,
      sourceName
    )
  ) {
    throw serviceError(
      400,
      "INVALID_IMPORT_SOURCE",
      "Invalid customer import source"
    );
  }

  if (typeof dryRun !== "boolean") {
    throw serviceError(
      400,
      "INVALID_DRY_RUN",
      "Invalid customer import mode"
    );
  }

  return withCustomerIdentityLock(
    () =>
      processBatch(
        actor,
        sourceName,
        {
          afterId,
          limit,
          dryRun,
        }
      )
  );
}

// Opt-in incremental scan. The explicit start date prevents repeating the
// completed historical import. ERP collections remain read-only.
async function runIncrementalCustomerSync() {
  if (process.env.BHARAT_CONNECT_ERP_SYNC_ENABLED !== "true") return { skipped: true };
  const start = new Date(process.env.BHARAT_CONNECT_ERP_SYNC_FROM || "");
  if (!Number.isFinite(start.getTime())) throw serviceError(400, "ERP_SYNC_START_REQUIRED", "Configure the incremental ERP sync start date");
  return withCustomerIdentityLock(async () => {
    const checkpoints = Customer.db.collection("bharat_connect_erp_checkpoints");
    const reviews = Customer.db.collection("bharat_connect_erp_reviews");
    const result = {};
    for (const [sourceName, source] of Object.entries(SOURCES)) {
      const checkpoint = await checkpoints.findOne({ _id: sourceName });
      const since = checkpoint?.updatedAt || start;
      const filter = checkpoint?.recordId
        ? { $or: [{ updatedAt: { $gt: since } }, { updatedAt: since, _id: { $gt: checkpoint.recordId } }] }
        : { updatedAt: { $gte: since } };
      if (sourceName === "sales_order") filter.isActive = { $ne: false };
      const records = await source.Model.find(filter).select(`${source.fields} updatedAt`)
        .sort({ updatedAt: 1, _id: 1 }).limit(MAX_IMPORT_BATCH_SIZE).maxTimeMS(config.mongoTimeoutMs).lean();
      let processed = 0;
      for (const record of records) {
        const input = cleanInput(source.transform(record));
        const links = await BusinessLink.find({ recordModel: source.recordModel, recordId: record._id,
          mailboxId: null, matchStatus: "confirmed" }).select("customerId").limit(2).maxTimeMS(config.mongoTimeoutMs).lean();
        let resolution;
        if (links.length) {
          const customer = links.length === 1 ? await Customer.findOne({ _id: links[0].customerId, status: "active" })
            .maxTimeMS(config.mongoTimeoutMs).lean() : null;
          const nameMatches = customer && matchesCompanyName(customer, normalizeCompanyName(input.companyName));
          const gstinMatches = !input.gstin || !customer?.gstinNumbers?.length || customer.gstinNumbers.includes(input.gstin);
          resolution = nameMatches && gstinMatches ? { mode: "link", customer } : review("ERP_IDENTITY_CHANGED");
        } else resolution = await resolveCustomer(input);
        const reviewId = `${sourceName}:${record._id}`;
        if (resolution.mode === "review") {
          await reviews.updateOne({ _id: reviewId }, { $set: { source: sourceName, recordId: record._id,
            companyName: input.companyName, reason: resolution.reason, status: "pending", sourceUpdatedAt: record.updatedAt,
            updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
        } else {
          await persistRecord({ _id: null }, sourceName, source, record, input, resolution);
          await reviews.updateOne({ _id: reviewId, status: "pending" }, { $set: { status: "resolved", updatedAt: new Date() } });
        }
        // Advance only after this record is safely linked or persisted for review.
        await checkpoints.updateOne({ _id: sourceName }, { $set: { updatedAt: record.updatedAt,
          recordId: record._id, checkedAt: new Date() }, $setOnInsert: { startedFrom: start } }, { upsert: true });
        processed++;
      }
      result[sourceName] = processed;
    }
    return result;
  });
}

async function listIncrementalReviews(actor) {
  requireSuperAdmin(actor);
  const items = await Customer.db.collection("bharat_connect_erp_reviews").find({ status: "pending" },
    { projection: { source: 1, recordId: 1, companyName: 1, reason: 1, updatedAt: 1 }, maxTimeMS: config.mongoTimeoutMs })
    .sort({ updatedAt: -1, _id: 1 }).limit(50).toArray();
  return { items, limit: 50 };
}
module.exports = { importCustomerBatch, runIncrementalCustomerSync, listIncrementalReviews };
