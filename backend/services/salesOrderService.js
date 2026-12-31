const { trackingGradePattern, buildGradeCatalog, extractTrackingGrades } = require("../util/orderTrackingGrade");
const { APPROVED_REVENUE_DATE_FIELD, getISTDateRange, getISTRevenuePeriods } = require("../util/revenueDates");
const { normalizeSteelMill } = require("../util/steelMills");
const SalesOrder = require("../model/salesOrderModel");
const pdfService = require("./pdfService");
const whatsappApprovalService = require("./whatsappApprovalService");
const mongoose = require("mongoose");
const finalApprovalService = require("./finalApprovalService");
const crypto = require("crypto");
const Enquiry = require("../model/enquiryModel");
const {
  buildCompanyNameSearchFilter,
} = require("../util/companyNameSearch");

let notificationService = null;

try {
  notificationService = require("./notificationService");
} catch (error) {
  console.log("Notification service not loaded =>", error.message);
}

const safeCreateNotification = async (payload) => {
  try {
    if (!notificationService?.createNotification) return;
    await notificationService.createNotification(payload);
  } catch (error) {
    console.log("NOTIFICATION ERROR =>", error.message);
  }
};

// ========================================
// SAFE WHATSAPP QUEUE
// Prevents 2-3 WhatsApp messages firing at exact same time
// ========================================
const whatsappQueue = [];
let whatsappQueueRunning = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const runWhatsappQueue = async () => {
  if (whatsappQueueRunning) return;

  whatsappQueueRunning = true;

  while (whatsappQueue.length > 0) {
    const job = whatsappQueue.shift();

    try {
      await job();
    } catch (error) {
      console.log("WHATSAPP QUEUE JOB ERROR =>", error.message);
    }

    await sleep(1500);
  }

  whatsappQueueRunning = false;
};

const enqueueWhatsapp = (job) => {
  whatsappQueue.push(job);
  runWhatsappQueue();
};

const cleanWhatsappNumber = (number = "") => {
  const cleaned = String(number || "").replace(/\D/g, "");

  if (!cleaned) return "";

  if (cleaned.length === 10) return `91${cleaned}`;

  return cleaned;
};

const getWhatsappChatId = (number = "") => {
  const cleaned = cleanWhatsappNumber(number);

  if (!cleaned) return "";

  return `${cleaned}@c.us`;
};

const sendSafeWhatsappMessage = async (number, message) => {
  const chatId = getWhatsappChatId(number);

  if (!chatId) {
    throw new Error("WhatsApp number missing");
  }

  return whatsappApprovalService.sendPlainWhatsappMessage(chatId, message);
};

const getBaseUrl = () => {
  return "https://dashboard.bharatspecialsteels.com";
};

const getBackendUrl = () => {
  return (
    process.env.BACKEND_URL ||
    "https://bharatspecialsteels.bharatspecialsteels.com"
  ).replace(/\/$/, "");
};

const getDashboardLink = () => {
  return `${getBaseUrl()}/dashboard#sales-order`;
};

const getPdfLink = (salesOrder) => {
  const fileUrl =
    salesOrder?.pdf?.fileUrl ||
    salesOrder?.finalSalesOrderPackage?.fileUrl ||
    "";

  if (!fileUrl) return "";

  const cleanFileUrl = fileUrl.startsWith("/") ? fileUrl : `/${fileUrl}`;

  return `${getBackendUrl()}${cleanFileUrl}`;
};

const formatCurrency = (value = 0) => {
  return Number(value || 0).toLocaleString("en-IN");
};

const formatStatus = (status = "") => {
  return String(status || "-").replaceAll("_", " ").toUpperCase();
};

const getSalesPersonWhatsappNumber = (salesOrder) => {
  return (
    salesOrder?.salesPersonWhatsappNumber ||
    salesOrder?.salesPersonMobile ||
    salesOrder?.salesPersonId?.whatsappNumber ||
    salesOrder?.salesPersonId?.mobileNumber ||
    ""
  );
};

const buildSalesOrderWhatsappBlock = (salesOrder) => {
  return `🏢 *Company:* ${salesOrder.companyName || "-"}
👤 *Sales Person:* ${salesOrder.salesPersonName || "-"}
📄 *PO No:* ${salesOrder.poNumber || "-"}
🧾 *Checklist:* ${salesOrder.checklistNumber || "-"}
💰 *Order Value:* ₹${formatCurrency(salesOrder.orderValue)}
📌 *Status:* ${formatStatus(salesOrder.approvalStatus)}
`;
};

const addHistoryAndSave = async (salesOrder, action, comment) => {
  try {
    salesOrder.approvalHistory.push({
      role: "system",
      action,
      comment,
    });

    await salesOrder.save();
  } catch (error) {
    console.log("APPROVAL HISTORY SAVE ERROR =>", error.message);
  }
};

const sendSalesOrderCreatedToAdminWhatsapp = async (salesOrder) => {
  if (!process.env.ADMIN_WHATSAPP_NUMBER) {
    throw new Error("ADMIN_WHATSAPP_NUMBER missing in env");
  }

  const message = `🚨 *New Sales Order Created*

 Sonia ji, a new Sales Order is pending for your checking.

 ${buildSalesOrderWhatsappBlock(salesOrder)}

 ✅ Please approve or put on hold from Bharat RMS dashboard.

 🔗 ${getDashboardLink()}`;

  return sendSafeWhatsappMessage(process.env.ADMIN_WHATSAPP_NUMBER, message);
};

 const sendAdminApprovedToSalesPersonWhatsapp = async (salesOrder) => {
  const number = getSalesPersonWhatsappNumber(salesOrder);

  const message = `✅ *Sales Order Checked by Sonia ji*

Hello *${salesOrder.salesPersonName || "Sales Team"}*,

Your Sales Order has been checked by Sonia ji and sent to *MD Sir* for final approval.

${buildSalesOrderWhatsappBlock(salesOrder)}

⏳ Current Status: *Pending MD Sir Approval*`;

  return sendSafeWhatsappMessage(number, message);
};

const sendAdminHoldToSalesPersonWhatsapp = async (
  salesOrder,
  rejectionComment
) => {
  const number = getSalesPersonWhatsappNumber(salesOrder);

  const message = `⛔ *Sales Order Put On Hold by Sonia ji*

Hello *${salesOrder.salesPersonName || "Sales Team"}*,

Your Sales Order has been put on hold by Sonia ji.

${buildSalesOrderWhatsappBlock(salesOrder)}

📝 *Reason:*
${rejectionComment || "-"}

Please revise and resubmit from Bharat RMS.`;

  return sendSafeWhatsappMessage(number, message);
};

const sendMdApprovedToSalesPersonAndAdminWhatsapp = async (salesOrder) => {
  const pdfLink = getPdfLink(salesOrder);
  const salesPersonNumber = getSalesPersonWhatsappNumber(salesOrder);

  const salesPersonMessage = `🎉 *Sales Order Finally Approved by MD Sir*

Hello *${salesOrder.salesPersonName || "Sales Team"}*,

Your Sales Order is now fully approved by MD Sir.

${buildSalesOrderWhatsappBlock(salesOrder)}

${pdfLink ? `📎 *PDF:* ${pdfLink}` : ""}

You can proceed with the next process.`;

  await sendSafeWhatsappMessage(salesPersonNumber, salesPersonMessage);

  if (process.env.ADMIN_WHATSAPP_NUMBER) {
    const adminMessage = `✅ *MD Sir Approved Sales Order*

Sonia ji, MD Sir has finally approved this Sales Order.

${buildSalesOrderWhatsappBlock(salesOrder)}

${pdfLink ? `📎 *PDF:* ${pdfLink}` : ""}`;

    await sendSafeWhatsappMessage(process.env.ADMIN_WHATSAPP_NUMBER, adminMessage);
  }
};

const sendMdHoldToSalesPersonAndAdminWhatsapp = async (
  salesOrder,
  rejectionComment
) => {
  const salesPersonNumber = getSalesPersonWhatsappNumber(salesOrder);

  const salesPersonMessage = `⛔ *Sales Order Put On Hold by MD Sir*

Hello *${salesOrder.salesPersonName || "Sales Team"}*,

MD Sir has put your Sales Order on hold.

${buildSalesOrderWhatsappBlock(salesOrder)}

📝 *MD Sir Reason:*
${rejectionComment || "-"}

Please revise and resubmit from Bharat RMS.`;

  await sendSafeWhatsappMessage(salesPersonNumber, salesPersonMessage);

  if (process.env.ADMIN_WHATSAPP_NUMBER) {
    const adminMessage = `⚠️ *MD Sir Put Sales Order On Hold*

Sonia ji, MD Sir has put this Sales Order on hold.

${buildSalesOrderWhatsappBlock(salesOrder)}

📝 *Reason:*
${rejectionComment || "-"}

Please coordinate with the salesperson.`;

    await sendSafeWhatsappMessage(process.env.ADMIN_WHATSAPP_NUMBER, adminMessage);
  }
};

// ========================================
// MANAGEMENT COMMENT -> SALESPERSON WHATSAPP
// ========================================
const sendManagementCommentToSalesPersonWhatsapp = async (
  salesOrder,
  message,
  senderName
) => {
  const salesPersonNumber =
    getSalesPersonWhatsappNumber(salesOrder);

  const whatsappMessage = `💬 *New Comment on Sales Order*

Hello *${salesOrder.salesPersonName || "Sales Team"}*,

*${senderName || "Management"}* has added a comment/question.

${buildSalesOrderWhatsappBlock(salesOrder)}

💬 *Comment:*
${message}

Please open the dashboard and reply.

🔗 ${getDashboardLink()}`;

  return sendSafeWhatsappMessage(
    salesPersonNumber,
    whatsappMessage
  );
};


// ========================================
// SALESPERSON COMMENT -> MANAGEMENT WHATSAPP
// ========================================
const sendSalesPersonCommentToManagementWhatsapp = async (
  salesOrder,
  message
) => {
  const whatsappMessage = `💬 *Salesperson Comment on Sales Order*

*${salesOrder.salesPersonName || "Sales Team"}* has added a comment/reply.

${buildSalesOrderWhatsappBlock(salesOrder)}

💬 *Comment:*
${message}

🔗 ${getDashboardLink()}`;

  // Send to Admin / Sonia
  if (process.env.ADMIN_WHATSAPP_NUMBER) {
    await sendSafeWhatsappMessage(
      process.env.ADMIN_WHATSAPP_NUMBER,
      whatsappMessage
    );
  }

  // Send to MD also when MD WhatsApp number exists on Sales Order.
  const managerNumber =
    salesOrder?.managerApproval?.managerWhatsappNumber ||
    process.env.MANAGER_WHATSAPP_NUMBER ||
    "";

  if (managerNumber) {
    const cleanedAdminNumber = cleanWhatsappNumber(
      process.env.ADMIN_WHATSAPP_NUMBER || ""
    );

    const cleanedManagerNumber =
      cleanWhatsappNumber(managerNumber);

    // Avoid duplicate if both numbers are accidentally same.
    if (
      !cleanedAdminNumber ||
      cleanedAdminNumber !== cleanedManagerNumber
    ) {
      await sendSafeWhatsappMessage(
        managerNumber,
        whatsappMessage
      );
    }
  }
};



// ========================================
// CREATE SALES ORDER
// ========================================


const createSalesOrder = async (
  payload,
  loggedInUser,
  uploadedPOFile,
  uploadedFeasibilityReportFile
) => {
  try {
    /* =====================================================
       ENQUIRY VALIDATION
    ===================================================== */

    const enquiryNumber = String(
      payload.enquiryNumber || ""
    ).trim();

    if (!enquiryNumber) {
      throw new Error(
        "Enquiry number is required to create sales order."
      );
    }

    const enquiry = await Enquiry.findOne({
      enquiryNumber,
    }).lean();

    if (!enquiry) {
      throw new Error(
        "Invalid enquiry number. No enquiry found."
      );
    }

    if (enquiry.closure?.status !== "won") {
      throw new Error(
        `Sales order can be created only for won enquiries. Current enquiry status is ${
          enquiry.closure?.status || "pending"
        }.`
      );
    }

    if (
      String(enquiry.salesPersonId) !==
        String(loggedInUser._id) &&
      ![
        "admin",
        "super_admin",
      ].includes(loggedInUser.role)
    ) {
      throw new Error(
        "You cannot create sales order for another salesperson's enquiry."
      );
    }

    /* =====================================================
       DUPLICATE SALES ORDER CHECK
    ===================================================== */

    const existingSalesOrder =
      await SalesOrder.findOne({
        enquiryNumber,

        isActive: {
          $ne: false,
        },
      }).lean();

    if (existingSalesOrder) {
      throw new Error(
        `Sales order already exists for enquiry number ${enquiryNumber}.`
      );
    }

    /* =====================================================
       BUSINESS ORDER TYPE

       Existing field:
       domestic
       international
       special_economic_zone
    ===================================================== */

    const businessOrderType =
      payload.orderType || "domestic";

    const validBusinessOrderTypes = [
      "domestic",
      "international",
      "special_economic_zone",
    ];

    if (
      !validBusinessOrderTypes.includes(
        businessOrderType
      )
    ) {
      throw new Error(
        "Invalid order type."
      );
    }

    /* =====================================================
       ORDER TRACKING TYPE

       H.O.
       N.H.O.

       IMPORTANT:
       This is different from orderType above.
    ===================================================== */

    const trackingOrderType = String(
      payload.trackingOrderType || "N.H.O."
    )
      .trim()
      .toUpperCase();

    const normalizedTrackingOrderType =
      trackingOrderType === "HO"
        ? "H.O."
        : trackingOrderType === "NHO"
        ? "N.H.O."
        : trackingOrderType;

    if (
      ![
        "H.O.",
        "N.H.O.",
      ].includes(
        normalizedTrackingOrderType
      )
    ) {
      throw new Error(
        "Invalid tracking order type. Use H.O. or N.H.O."
      );
    }

    /* =====================================================
       STEEL MILL VALIDATION

       H.O.
       - steelMill = ""
       - otherSteelMill = ""

       N.H.O.
       - steelMill is mandatory

       N.H.O. + Others
       - otherSteelMill is mandatory
    ===================================================== */

    const requestedSteelMill =
      String(
        payload.steelMill || ""
      ).trim();

    const requestedOtherSteelMill =
      String(
        payload.otherSteelMill || ""
      ).trim();

    /*
     * These are the ONLY values that will be stored.
     *
     * This prevents stale frontend values from remaining
     * if user selects N.H.O. first and later changes to H.O.
     */
    let normalizedSteelMill = "";
    let normalizedOtherSteelMill = "";

    if (
      normalizedTrackingOrderType ===
      "N.H.O."
    ) {
      if (!requestedSteelMill) {
        throw new Error(
          "Steel mill is required for N.H.O. sales order."
        );
      }

      normalizedSteelMill = normalizeSteelMill(requestedSteelMill);

      if (!normalizedSteelMill) {
        throw new Error(
          "Invalid steel mill selected."
        );
      }

      /*
       * CUSTOM / OTHER MILL
       */
      if (
        normalizedSteelMill === "Others"
      ) {
        if (!requestedOtherSteelMill) {
          throw new Error(
            "Please enter steel mill name when Others is selected."
          );
        }

        if (
          requestedOtherSteelMill.length < 2
        ) {
          throw new Error(
            "Please enter a valid steel mill name."
          );
        }

        if (
          requestedOtherSteelMill.length >
          150
        ) {
          throw new Error(
            "Steel mill name is too long."
          );
        }

        normalizedOtherSteelMill =
          requestedOtherSteelMill;
      }
    }

    /* =====================================================
       FINAL STEEL MILL DISPLAY NAME

       Examples:

       Jassar Forging
       OR
       ABC Steel (when Others selected)

       H.O. = ""
    ===================================================== */

    const finalSteelMillName =
      normalizedTrackingOrderType ===
      "N.H.O."
        ? normalizedSteelMill ===
          "Others"
          ? normalizedOtherSteelMill
          : normalizedSteelMill
        : "";

    /* =====================================================
       N.H.O. VALIDATION

       Existing behaviour remains unchanged.
       N.H.O. depends on supplyCondition
       for Order Tracking process generation.
    ===================================================== */

    if (
      normalizedTrackingOrderType ===
        "N.H.O." &&
      !payload.supplyCondition
    ) {
      throw new Error(
        "Supply condition is required for N.H.O. order tracking."
      );
    }

    /* =====================================================
       CREATE SALES ORDER
    ===================================================== */

    const salesOrder =
      new SalesOrder({
        ...payload,

        enquiryNumber,

        enquiryFormFilled:
          "yes",

        /* -----------------------------------------------
           Existing business order type
        ----------------------------------------------- */

        orderType:
          businessOrderType,

        /* -----------------------------------------------
           H.O. / N.H.O.
        ----------------------------------------------- */

        trackingOrderType:
          normalizedTrackingOrderType,

        /* -----------------------------------------------
           STEEL MILL

           H.O.
           steelMill = ""
           otherSteelMill = ""

           N.H.O. predefined mill
           steelMill = selected mill
           otherSteelMill = ""

           N.H.O. + Others
           steelMill = "Others"
           otherSteelMill = typed mill
        ----------------------------------------------- */

        steelMill:
          normalizedSteelMill,

        otherSteelMill:
          normalizedOtherSteelMill,

        /* -----------------------------------------------
           Logged-in salesperson
        ----------------------------------------------- */

        salesPersonId:
          loggedInUser._id,

        salesPersonName:
          loggedInUser.name,

        salesPersonEmail:
          loggedInUser.email,

        salesPersonMobile:
          loggedInUser.mobileNumber,

        /* -----------------------------------------------
           CUSTOMER PO FILE
        ----------------------------------------------- */

        customerPOFile:
          uploadedPOFile
            ? {
                originalName:
                  uploadedPOFile.originalname,

                fileName:
                  uploadedPOFile.filename,

                filePath:
                  uploadedPOFile.path,

                fileUrl:
                  `/uploads/customer-po/${uploadedPOFile.filename}`,

                uploadedAt:
                  new Date(),
              }
            : undefined,

        /* -----------------------------------------------
           FEASIBILITY REPORT
        ----------------------------------------------- */

        feasibilityReportFile:
          uploadedFeasibilityReportFile
            ? {
                originalName:
                  uploadedFeasibilityReportFile.originalname,

                fileName:
                  uploadedFeasibilityReportFile.filename,

                filePath:
                  uploadedFeasibilityReportFile.path,

                fileUrl:
                  `/uploads/feasibility-report/${uploadedFeasibilityReportFile.filename}`,

                uploadedAt:
                  new Date(),
              }
            : undefined,

        /* -----------------------------------------------
           APPROVAL HISTORY

           Existing file-based wording preserved.
           Steel mill appended for N.H.O.
        ----------------------------------------------- */

        approvalHistory: [
          {
            actionBy:
              loggedInUser._id,

            role:
              "salesperson",

            action:
              "created",

            comment:
              uploadedPOFile &&
              uploadedFeasibilityReportFile
                ? `Sales order created with customer PO file and feasibility report for won enquiry ${enquiryNumber}. Tracking type: ${normalizedTrackingOrderType}${
                    finalSteelMillName
                      ? `. Steel Mill: ${finalSteelMillName}`
                      : ""
                  }`
                : uploadedPOFile
                ? `Sales order created with customer PO file for won enquiry ${enquiryNumber}. Tracking type: ${normalizedTrackingOrderType}${
                    finalSteelMillName
                      ? `. Steel Mill: ${finalSteelMillName}`
                      : ""
                  }`
                : uploadedFeasibilityReportFile
                ? `Sales order created with feasibility report for won enquiry ${enquiryNumber}. Tracking type: ${normalizedTrackingOrderType}${
                    finalSteelMillName
                      ? `. Steel Mill: ${finalSteelMillName}`
                      : ""
                  }`
                : `Sales order created for won enquiry ${enquiryNumber}. Tracking type: ${normalizedTrackingOrderType}${
                    finalSteelMillName
                      ? `. Steel Mill: ${finalSteelMillName}`
                      : ""
                  }`,
          },
        ],
      });

    /* =====================================================
       SAVE SALES ORDER
    ===================================================== */

    let savedOrder =
      await salesOrder.save();

    /* =====================================================
       GENERATE PDF
    ===================================================== */

    try {
      const pdfDetails =
        await pdfService.generateSalesOrderPdf(
          savedOrder
        );

      if (
        !pdfDetails ||
        !pdfDetails.fileName ||
        !pdfDetails.filePath ||
        !pdfDetails.fileUrl
      ) {
        throw new Error(
          "PDF details missing"
        );
      }

      savedOrder.pdf = {
        generated: true,

        fileName:
          pdfDetails.fileName,

        filePath:
          pdfDetails.filePath,

        fileUrl:
          pdfDetails.fileUrl,

        generatedAt:
          new Date(),
      };

      savedOrder.finalSalesOrderPackage = {
        generated: true,

        fileName:
          pdfDetails.fileName,

        filePath:
          pdfDetails.filePath,

        fileUrl:
          pdfDetails.fileUrl,

        generatedAt:
          new Date(),
      };

      savedOrder.preShipmentInspectionPdf = {
        generated: true,

        fileName:
          pdfDetails.fileName,

        filePath:
          pdfDetails.filePath,

        fileUrl:
          pdfDetails.fileUrl,

        generatedAt:
          new Date(),
      };

      savedOrder.approvalHistory.push({
        role:
          "system",

        action:
          "pdf_generated",

        comment:
          "Sales order PDF generated successfully during creation",
      });

      savedOrder =
        await savedOrder.save();
    } catch (pdfError) {
      /*
       * EXISTING BEHAVIOUR:
       *
       * If PDF generation fails,
       * remove the Sales Order.
       */

      await SalesOrder.deleteOne({
        _id:
          savedOrder._id,
      });

      throw new Error(
        `PDF not generated. Failed to create sales order. ${pdfError.message}`
      );
    }

    /* =====================================================
       CREATE NOTIFICATION
    ===================================================== */

    await safeCreateNotification({
      module:
        "sales_order",

      event:
        "created",

      title:
        "New Sales Order Created",

      message:
        `${loggedInUser.name} created a sales order for ${savedOrder.companyName}`,

      priority:
        "high",

      targetRoles: [
        "admin",
      ],

      createdBy:
        loggedInUser._id,

      referenceId:
        savedOrder._id,

      referenceModel:
        "SalesOrder",

      actionUrl:
        "/dashboard#sales-order",

      meta: {
        companyName:
          savedOrder.companyName,

        poNumber:
          savedOrder.poNumber,

        enquiryNumber:
          savedOrder.enquiryNumber,

        salesPersonName:
          loggedInUser.name,

        /*
         * Existing commercial/business order type
         */
        orderType:
          savedOrder.orderType,

        /*
         * H.O. / N.H.O.
         */
        trackingOrderType:
          savedOrder.trackingOrderType,

        /*
         * STEEL MILL
         *
         * steelMill:
         * predefined name OR "Others"
         *
         * otherSteelMill:
         * custom name only when Others
         *
         * steelMillDisplayName:
         * actual mill name useful for UI/reporting
         */
        steelMill:
          savedOrder.steelMill || "",

        otherSteelMill:
          savedOrder.otherSteelMill || "",

        steelMillDisplayName:
          savedOrder.steelMill ===
          "Others"
            ? savedOrder.otherSteelMill ||
              ""
            : savedOrder.steelMill ||
              "",

        /*
         * Existing supply condition
         */
        supplyCondition:
          savedOrder.supplyCondition,
      },
    });

    /* =====================================================
       WHATSAPP

       Existing behaviour unchanged.
    ===================================================== */

    setImmediate(() => {
      enqueueWhatsapp(
        async () => {
          const freshOrder =
            await SalesOrder.findById(
              savedOrder._id
            );

          if (!freshOrder) {
            return;
          }

          try {
            await sendSalesOrderCreatedToAdminWhatsapp(
              freshOrder
            );

            await addHistoryAndSave(
              freshOrder,
              "whatsapp_group_sent",
              "Sales order creation WhatsApp sent to Sonia"
            );
          } catch (waError) {
            console.log(
              "SALES ORDER CREATE ADMIN WHATSAPP ERROR =>",
              waError.message
            );

            await addHistoryAndSave(
              freshOrder,
              "failed",
              `Sales order creation admin WhatsApp failed: ${waError.message}`
            );
          }
        }
      );
    });

    /* =====================================================
       RETURN
    ===================================================== */

    return savedOrder;
  } catch (error) {
    throw error;
  }
};

const generateSalesOrderPdfById = async (salesOrderId) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId);

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    if (!salesOrder.customerPOFile?.filePath) {
      throw new Error("Customer PO file is required before generating final PDF");
    }

    const pdfDetails = await pdfService.generateSalesOrderPdf(salesOrder);

    salesOrder.pdf = {
      generated: true,
      fileName: pdfDetails.fileName,
      filePath: pdfDetails.filePath,
      fileUrl: pdfDetails.fileUrl,
      generatedAt: new Date(),
    };

    salesOrder.finalSalesOrderPackage = {
      generated: true,
      fileName: pdfDetails.fileName,
      filePath: pdfDetails.filePath,
      fileUrl: pdfDetails.fileUrl,
      generatedAt: new Date(),
    };

    salesOrder.preShipmentInspectionPdf = {
      generated: true,
      fileName: pdfDetails.fileName,
      filePath: pdfDetails.filePath,
      fileUrl: pdfDetails.fileUrl,
      generatedAt: new Date(),
    };

    salesOrder.approvalHistory.push({
      role: "system",
      action: "pdf_generated",
      comment: "Final sales order package PDF generated",
    });

    await salesOrder.save();

    return salesOrder;
  } catch (error) {
    throw error;
  }
};

// ========================================
// GET ALL SALES ORDERS
// ========================================
const getAllSalesOrders = async (query, user) => {
  try {
    const {
      page = 1,
      limit = 20,
      salesPersonId,
      fromDate,
      toDate,
      approvalStatus,
      approvalTab,
      customerType,
      companyName,
      poNumber,
    } = query;

    const filter = {
  isActive: { $ne: false },
};

    if (user.role === "admin" || user.role === "super_admin") {
      if (salesPersonId) {
        filter.salesPersonId = new mongoose.Types.ObjectId(salesPersonId);
      }
    } else {
      filter.salesPersonId = new mongoose.Types.ObjectId(user.id);
    }

    // Metadata covers every accessible order, independently of active list filters.
    const gradeScope = { isActive: { $ne: false } };
    if (user.role !== "admin" && user.role !== "super_admin") {
      gradeScope.salesPersonId = filter.salesPersonId;
    }
    if (query.grade) {
      const selected = [...new Set((Array.isArray(query.grade) ? query.grade : [query.grade])
        .flatMap(value => String(value).split(",")).map(value => value.trim()).filter(Boolean))];
      if (selected.length) {
        const pattern = new RegExp(selected.map(value => trackingGradePattern(value).source).join("|"), "i");
        filter.sizeGradeQuantityRate = pattern;
      }
    }

    if (approvalTab === "approved") {
      filter.approvalStatus = "approved";
    } else if (approvalTab === "pending_rejected") {
      filter.approvalStatus = { $ne: "approved" };
    } else if (approvalStatus) {
      filter.approvalStatus = approvalStatus;
    }

    if (customerType) filter.customerType = customerType;

   if (companyName) {
  const companySearchScope = {
    isActive: { $ne: false },
  };

  // Preserve existing salesperson access restrictions.
  if (filter.salesPersonId) {
    companySearchScope.salesPersonId = filter.salesPersonId;
  }

  filter.companyName = await buildCompanyNameSearchFilter({
    model: SalesOrder,
    searchValue: companyName,
    scope: companySearchScope,
  });
}

    if (poNumber) {
      filter.poNumber = { $regex: poNumber, $options: "i" };
    }

    if (fromDate || toDate) {
      const dateField = filter.approvalStatus === "approved" ? APPROVED_REVENUE_DATE_FIELD : "orderDate";
      filter[dateField] = getISTDateRange(fromDate, toDate);
    }

    const skip = (Number(page) - 1) * Number(limit);
    const totalRecords = await SalesOrder.countDocuments(filter);

    const buildApprovedSummary = async (dateFilter = null) => {
      const summaryFilter = {
        ...filter,
        approvalStatus: "approved",
      };

      delete summaryFilter.orderDate;

      if (dateFilter) {
        summaryFilter[APPROVED_REVENUE_DATE_FIELD] = dateFilter;
      } else if (fromDate || toDate) {
        summaryFilter[APPROVED_REVENUE_DATE_FIELD] = getISTDateRange(fromDate, toDate);
      }

      const result = await SalesOrder.aggregate([
        { $match: summaryFilter },
        {
          $group: {
            _id: null,
            totalApprovedOrders: { $sum: 1 },
            totalApprovedValue: {
              $sum: {
                $convert: {
                  input: "$orderValue",
                  to: "double",
                  onError: 0,
                  onNull: 0,
                },
              },
            },
          },
        },
      ]);

      return {
        totalApprovedOrders: result[0]?.totalApprovedOrders || 0,
        totalApprovedValue: result[0]?.totalApprovedValue || 0,
      };
    };

    const periods = getISTRevenuePeriods();
    const todayApprovedSummary = await buildApprovedSummary(periods.today);
    const monthApprovedSummary = await buildApprovedSummary(periods.month);
    const filteredApprovedSummary = fromDate || toDate
      ? await buildApprovedSummary()
      : monthApprovedSummary;

    const salesOrders = await SalesOrder.aggregate([
      { $match: filter },
      {
        $lookup: {
          from: "users",
          localField: "salesPersonId",
          foreignField: "_id",
          as: "salesPersonId",
        },
      },
      {
        $unwind: {
          path: "$salesPersonId",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "checkedByAdminId",
          foreignField: "_id",
          as: "checkedByAdminId",
        },
      },
      {
        $unwind: {
          path: "$checkedByAdminId",
          preserveNullAndEmptyArrays: true,
        },
      },
     {
  $addFields: {
    latestActivityDate: {
      $switch: {
        branches: [
          {
            case: { $eq: ["$approvalStatus", "approved"] },
            then: { $ifNull: ["$managerApproval.approvedAt", "$updatedAt"] },
          },
          {
            case: { $eq: ["$approvalStatus", "pending_manager_approval"] },
            then: { $ifNull: ["$checkedAt", "$updatedAt"] },
          },
          {
            case: { $eq: ["$approvalStatus", "pending_admin_review"] },
            then: { $ifNull: ["$lastSubmittedAt", "$createdAt"] },
          },
          {
            case: { $eq: ["$approvalStatus", "rejected_by_admin"] },
            then: { $ifNull: ["$adminApproval.rejectedAt", "$updatedAt"] },
          },
          {
            case: { $eq: ["$approvalStatus", "rejected_by_manager"] },
            then: { $ifNull: ["$managerApproval.rejectedAt", "$updatedAt"] },
          },
        ],
        default: { $ifNull: ["$updatedAt", "$createdAt"] },
      },
    },
  },
},
{
  $sort: {
    latestActivityDate: -1,
    updatedAt: -1,
    createdAt: -1,
  },
},
      { $skip: skip },
      { $limit: Number(limit) },
      {
        $project: {
          orderDate: 1,
          createdAt: 1,
          updatedAt: 1,
          companyName: 1,
          companyAddress: 1,
          gstinNumber: 1,
          poNumber: 1,
          checklistNumber: 1,
          customerType: 1,
          paymentTerms: 1,
          otherPaymentTerms: 1,
          orderValue: 1,
          isPaymentTermsApprovedByManagement: 1,
          paymentTermsApprovedBy: 1,
          previousPaymentStatus: 1,
          previousPaymentRemark: 1,
          specialNote: 1,
          poAsPerQuotation: 1,
          billingAddress: 1,
          shippingAddress: 1,
          enquiryFormFilled: 1,
          enquiryNumber: 1,
          sizeGradeQuantityRate: 1,
          supplyCondition: 1,
          otherSupplyConditions: 1,
          cutLengthRequired: 1,
          cuttingCost: 1,
          cuttingExtraCharges: 1,
          freight: 1,
          freightExtraCharges: 1,
          tolerance: 1,
          deliveryTime: 1,
          endUseOfCustomer: 1,
          testCertificateRequired: 1,
          approvalStatus: 1,
          isEditableBySalesPerson: 1,
          revisionCount: 1,
          lastSubmittedAt: 1,
          contactPersonName: 1,
          contactPersonNumber: 1,
          contactPersonEmail: 1,
          contactPersonEmailId: 1,
          pdf: 1,
          finalSalesOrderPackage: 1,
          preShipmentInspectionPdf: 1,
          customerPOFile: 1,
          managerApproval: 1,
          adminApproval: 1,
          managementDiscussion: 1,
          approvalHistory: 1,
          "salesPersonId._id": 1,
          "salesPersonId.name": 1,
          "salesPersonId.email": 1,
          "salesPersonId.mobileNumber": 1,
          "salesPersonId.whatsappNumber": 1,
          "checkedByAdminId._id": 1,
          "checkedByAdminId.name": 1,
          "checkedByAdminId.email": 1,
        },
      },
    ]);

    const materialTexts = await SalesOrder.distinct("sizeGradeQuantityRate", gradeScope);
    const gradeCatalog = buildGradeCatalog(materialTexts);
    const grades = extractTrackingGrades(materialTexts);
    return {
      salesOrders,
      gradeCatalog,
      grades,
      summary: {
        todayApproved: todayApprovedSummary,
        monthApproved: monthApprovedSummary,
        filteredApproved: filteredApprovedSummary,
      },
      pagination: {
        totalRecords,
        currentPage: Number(page),
        totalPages: Math.ceil(totalRecords / Number(limit)),
        limit: Number(limit),
      },
    };
  } catch (error) {
    throw error;
  }
};

// ========================================
// GET SINGLE SALES ORDER
// ========================================
const getSalesOrderById = async (salesOrderId) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId)
      .populate("salesPersonId", "name email mobileNumber whatsappNumber")
      .populate("checkedByAdminId", "name email");

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    return salesOrder;
  } catch (error) {
    throw error;
  }
};

// ========================================
// UPDATE SALES ORDER
// ========================================
const updateSalesOrder = async (
  salesOrderId,
  payload,
  loggedInUser,
  uploadedPOFile,
  uploadedFeasibilityReportFile
) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId);

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    if (!salesOrder.isEditableBySalesPerson) {
      throw new Error("Sales order cannot be edited right now");
    }

    // An edit opened before MD approval must not reopen the approved order.
    salesOrder.$where = { approvalStatus: salesOrder.approvalStatus, isEditableBySalesPerson: true };
    const preservedCustomerPOFile = salesOrder.customerPOFile;
    const preservedFeasibilityReportFile = salesOrder.feasibilityReportFile;

    Object.keys(payload).forEach((key) => {
      if (key === "pdf") return;
      if (key === "finalSalesOrderPackage") return;
      if (key === "preShipmentInspectionPdf") return;
      if (key === "customerPOFile") return;
      if (key === "feasibilityReportFile") return;
      if (key === "approvalHistory") return;
      if (key === "approvalStatus") return;
      if (key === "isEditableBySalesPerson") return;

      if (payload[key] !== undefined && payload[key] !== null) {
        salesOrder[key] = payload[key];
      }
    });

    if (!salesOrder.orderType) {
      salesOrder.orderType = "domestic";
    }

    if (uploadedPOFile) {
      salesOrder.customerPOFile = {
        originalName: uploadedPOFile.originalname,
        fileName: uploadedPOFile.filename,
        filePath: uploadedPOFile.path,
        fileUrl: `/uploads/customer-po/${uploadedPOFile.filename}`,
        uploadedAt: new Date(),
      };
    } else {
      salesOrder.customerPOFile = preservedCustomerPOFile;
    }

    if (uploadedFeasibilityReportFile) {
      salesOrder.feasibilityReportFile = {
        originalName: uploadedFeasibilityReportFile.originalname,
        fileName: uploadedFeasibilityReportFile.filename,
        filePath: uploadedFeasibilityReportFile.path,
        fileUrl: `/uploads/feasibility-report/${uploadedFeasibilityReportFile.filename}`,
        uploadedAt: new Date(),
      };
    } else {
      salesOrder.feasibilityReportFile = preservedFeasibilityReportFile;
    }

    salesOrder.approvalStatus = "pending_admin_review";
    salesOrder.isEditableBySalesPerson = false;

    salesOrder.adminApproval = {};
    salesOrder.managerApproval = {};
    salesOrder.checkedByAdminId = null;
    salesOrder.checkedByAdminName = null;
    salesOrder.checkedAt = null;

    salesOrder.revisionCount = (salesOrder.revisionCount || 0) + 1;
    salesOrder.lastSubmittedAt = new Date();

    salesOrder.approvalHistory.push({
      actionBy: loggedInUser._id,
      role: "salesperson",
      action: "resubmitted",
      comment:
        uploadedPOFile && uploadedFeasibilityReportFile
          ? "Sales order updated with new customer PO file and feasibility report and resubmitted after hold"
          : uploadedPOFile
          ? "Sales order updated with new customer PO file and resubmitted after hold"
          : uploadedFeasibilityReportFile
          ? "Sales order updated with new feasibility report and resubmitted after hold"
          : "Sales order updated and resubmitted after hold",
    });

    const updatedOrder = await salesOrder.save();
    delete updatedOrder.$where;

    await safeCreateNotification({
      module: "sales_order",
      event: "resubmitted",
      title: "Sales Order Resubmitted",
      message: `${loggedInUser.name} resubmitted sales order for ${updatedOrder.companyName}`,
      priority: "high",
      targetRoles: ["admin"],
      createdBy: loggedInUser._id,
      referenceId: updatedOrder._id,
      referenceModel: "SalesOrder",
      actionUrl: "/dashboard#sales-order",
      meta: {
        companyName: updatedOrder.companyName,
        poNumber: updatedOrder.poNumber,
        salesPersonName: loggedInUser.name,
        orderType: updatedOrder.orderType,
      },
    });

    const pdfDetails = await pdfService.generateSalesOrderPdf(updatedOrder);

    updatedOrder.pdf = {
      generated: true,
      fileName: pdfDetails.fileName,
      filePath: pdfDetails.filePath,
      fileUrl: pdfDetails.fileUrl,
      generatedAt: new Date(),
      revisionNo: updatedOrder.revisionCount || 0,
    };

    updatedOrder.finalSalesOrderPackage = {
      generated: true,
      fileName: pdfDetails.fileName,
      filePath: pdfDetails.filePath,
      fileUrl: pdfDetails.fileUrl,
      generatedAt: new Date(),
    };

    updatedOrder.preShipmentInspectionPdf = {
      generated: true,
      fileName: pdfDetails.fileName,
      filePath: pdfDetails.filePath,
      fileUrl: pdfDetails.fileUrl,
      generatedAt: new Date(),
    };

    updatedOrder.approvalHistory.push({
      role: "system",
      action: "pdf_generated",
      comment: "Fresh PDF generated after sales order resubmission",
    });

    await updatedOrder.save();

    setImmediate(() => {
      enqueueWhatsapp(async () => {
        const freshOrder = await SalesOrder.findById(updatedOrder._id);

        if (!freshOrder) return;

        try {
          await sendSalesOrderCreatedToAdminWhatsapp(freshOrder);

          await addHistoryAndSave(
            freshOrder,
            "whatsapp_sent",
            "Sales order resubmission WhatsApp sent to Sonia"
          );
        } catch (waError) {
          console.log(
            "SALES ORDER RESUBMIT ADMIN WHATSAPP ERROR =>",
            waError.message
          );

          await addHistoryAndSave(
            freshOrder,
            "failed",
            `Sales order resubmission admin WhatsApp failed: ${waError.message}`
          );
        }
      });
    });

    return updatedOrder;
  } catch (error) {
    throw error;
  }
};

// ========================================
// ADMIN APPROVE BACKGROUND TASK
// ========================================
const runAdminApprovalBackgroundTasks = (SalesOrderModel, salesOrderId) => {
  setImmediate(() => {
    enqueueWhatsapp(async () => {
      const salesOrder = await SalesOrderModel.findById(salesOrderId).populate(
        "salesPersonId",
        "name email mobileNumber whatsappNumber"
      );

      if (!salesOrder) {
        console.log("ADMIN APPROVAL BACKGROUND: Sales order not found");
        return;
      }

      try {
        await sendAdminApprovedToSalesPersonWhatsapp(salesOrder);

        await addHistoryAndSave(
          salesOrder,
          "whatsapp_sent",
          "Sonia approval WhatsApp sent to salesperson"
        );
      } catch (waError) {
        console.log("SALESPERSON WHATSAPP ERROR =>", waError.message);

        await addHistoryAndSave(
          salesOrder,
          "failed",
          `Salesperson WhatsApp failed after Sonia approval: ${waError.message}`
        );
      }

      // try {
      //   await whatsappApprovalService.sendMdApprovalWhatsapp(salesOrder);

      //   await addHistoryAndSave(
      //     salesOrder,
      //     "whatsapp_group_sent",
      //     "WhatsApp approval request sent to MD Sir"
      //   );
      // } catch (waError) {
      //   console.log("MD WHATSAPP REQUEST ERROR =>", waError.message);

      //   await addHistoryAndSave(
      //     salesOrder,
      //     "failed",
      //     `MD WhatsApp request failed: ${waError.message}`
      //   );
      // }
    });
  });
};

// ========================================
// ADMIN HOLD BACKGROUND TASK
// ========================================
const runAdminRejectBackgroundTasks = (
  SalesOrderModel,
  salesOrderId,
  rejectionComment
) => {
  setImmediate(() => {
    enqueueWhatsapp(async () => {
      const salesOrder = await SalesOrderModel.findById(salesOrderId).populate(
        "salesPersonId",
        "name email mobileNumber whatsappNumber"
      );

      if (!salesOrder) {
        console.log("ADMIN REJECT BACKGROUND: Sales order not found");
        return;
      }

      try {
        await sendAdminHoldToSalesPersonWhatsapp(
          salesOrder,
          rejectionComment
        );

        await addHistoryAndSave(
          salesOrder,
          "whatsapp_sent",
          "Sonia hold WhatsApp sent to salesperson"
        );
      } catch (waError) {
        console.log("ADMIN HOLD WHATSAPP ERROR =>", waError.message);

        await addHistoryAndSave(
          salesOrder,
          "failed",
          `Sonia hold WhatsApp failed: ${waError.message}`
        );
      }
    });
  });
};

// ========================================
// ADMIN APPROVE
// ========================================
// ========================================
// ADMIN APPROVE
// Admin approval only moves order to MD approval.
// Final approval is always done by MD / super_admin.
// ========================================
const approveSalesOrderByAdmin = async (salesOrderId, loggedInAdmin) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId);

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    if (salesOrder.approvalStatus !== "pending_admin_review") {
      throw new Error("Sales order is not pending Sonia review.");
    }

    salesOrder.approvalStatus = "pending_manager_approval";
    salesOrder.isEditableBySalesPerson = false;

    salesOrder.checkedByAdminId = loggedInAdmin._id;
    salesOrder.checkedByAdminName = loggedInAdmin.name;
    salesOrder.checkedAt = new Date();

    salesOrder.adminApproval = {
      ...salesOrder.adminApproval,
      approvedBy: loggedInAdmin._id,
      approvedAt: new Date(),
      rejectionComment: "",
    };

    const approvalToken = crypto.randomBytes(32).toString("hex");

    salesOrder.managerEmailApproval = {
      token: approvalToken,
      tokenCreatedAt: new Date(),
    };

    salesOrder.approvalHistory.push({
      actionBy: loggedInAdmin._id,
      role: "admin",
      action: "admin_approved",
      comment: "Sales order approved by Sonia and sent for MD Sir approval",
    });

    await salesOrder.save();

    await safeCreateNotification({
      module: "sales_order",
      event: "admin_approved",
      title: "Sales Order Ready for MD Approval",
      message: `${loggedInAdmin.name} approved ${salesOrder.companyName}. MD Sir approval required.`,
      priority: "urgent",
      targetRoles: ["super_admin"],
      createdBy: loggedInAdmin._id,
      referenceId: salesOrder._id,
      referenceModel: "SalesOrder",
      actionUrl: "/dashboard#sales-order",
      meta: {
        companyName: salesOrder.companyName,
        poNumber: salesOrder.poNumber,
        adminName: loggedInAdmin.name,
        salesPersonName: salesOrder.salesPersonName,
      },
    });

    runAdminApprovalBackgroundTasks(salesOrder.constructor, salesOrder._id);

    return salesOrder;
  } catch (error) {
    throw error;
  }
};

// ========================================
// ADMIN HOLD
// Admin can hold only before MD final review.
// Salesperson can edit and resubmit.
// ========================================
const rejectSalesOrderByAdmin = async (
  salesOrderId,
  rejectionComment,
  loggedInAdmin
) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId);

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    if (salesOrder.approvalStatus !== "pending_admin_review") {
      throw new Error("Sales order is not pending Sonia review.");
    }

    salesOrder.approvalStatus = "rejected_by_admin";
    salesOrder.isEditableBySalesPerson = true;

    salesOrder.adminApproval = {
      ...salesOrder.adminApproval,
      rejectedBy: loggedInAdmin._id,
      rejectedAt: new Date(),
      rejectionComment,
    };

    salesOrder.approvalHistory.push({
      actionBy: loggedInAdmin._id,
      role: "admin",
      action: "admin_rejected",
      comment: rejectionComment,
    });

    await salesOrder.save();

    await safeCreateNotification({
      module: "sales_order",
      event: "admin_rejected",
      title: "Sales Order Put On Hold by Admin",
      message: `${salesOrder.companyName} sales order was put on hold by ${loggedInAdmin.name}`,
      priority: "high",
      targetUserIds: [salesOrder.salesPersonId],
      createdBy: loggedInAdmin._id,
      referenceId: salesOrder._id,
      referenceModel: "SalesOrder",
      actionUrl: "/dashboard#sales-order",
      meta: {
        companyName: salesOrder.companyName,
        poNumber: salesOrder.poNumber,
        rejectionComment,
        rejectedBy: loggedInAdmin.name,
      },
    });

    runAdminRejectBackgroundTasks(
      salesOrder.constructor,
      salesOrder._id,
      rejectionComment
    );

    return salesOrder;
  } catch (error) {
    throw error;
  }
};

// ========================================
// MANAGER / MD APPROVE
// MD approval is always final.
// MD can approve directly from pending_admin_review
// OR after Sonia approval from pending_manager_approval.
// ========================================
const approveSalesOrderByManager = async (salesOrderId, loggedInManager) => {
  const salesOrder = await SalesOrder.findById(salesOrderId).populate(
    "salesPersonId",
    "name email mobileNumber whatsappNumber"
  );

  if (!salesOrder) {
    throw new Error("Sales order not found");
  }

  if (
    !["pending_admin_review", "pending_manager_approval", "rejected_by_admin", "rejected_by_manager"].includes(
      salesOrder.approvalStatus
    )
  ) {
    throw new Error("Sales order is not pending MD Sir approval.");
  }

  const wasDirectMdApproval =
    ["pending_admin_review", "rejected_by_admin"].includes(salesOrder.approvalStatus);

  // Do not approve a stale held order after the salesperson has resubmitted it.
  salesOrder.$where = { approvalStatus: salesOrder.approvalStatus };
  salesOrder.approvalHistory.push({
    actionBy: loggedInManager._id,
    role: "manager",
    action: wasDirectMdApproval
      ? "manager_direct_approved"
      : "manager_approved",
    comment: wasDirectMdApproval
      ? "MD Sir directly approved sales order without Sonia review"
      : "MD Sir finally approved sales order",
  });

  await salesOrder.save();

  const approvedOrder = await finalApprovalService.finalApproveSalesOrder(
    salesOrder,
    {
      managerId: loggedInManager._id,
      managerName: "MD Sir",
      managerEmail: loggedInManager.email,
    },
    "dashboard"
  );

  await safeCreateNotification({
    module: "sales_order",
    event: "manager_approved",
    title: "Sales Order Approved by MD Sir",
    message: `${approvedOrder.companyName} sales order has been finally approved by MD Sir`,
    priority: "high",
    targetUserIds: [approvedOrder.salesPersonId || salesOrder.salesPersonId],
    targetRoles: ["admin"],
    createdBy: loggedInManager._id,
    referenceId: approvedOrder._id,
    referenceModel: "SalesOrder",
    actionUrl: "/dashboard#sales-order",
    meta: {
      companyName: approvedOrder.companyName,
      poNumber: approvedOrder.poNumber,
      salesPersonName: approvedOrder.salesPersonName,
      managerName: "MD Sir",
      directApproval: wasDirectMdApproval,
    },
  });

  setImmediate(() => {
    enqueueWhatsapp(async () => {
      const freshOrder = await SalesOrder.findById(approvedOrder._id).populate(
        "salesPersonId",
        "name email mobileNumber whatsappNumber"
      );

      if (!freshOrder) return;

      try {
        await sendMdApprovedToSalesPersonAndAdminWhatsapp(freshOrder);

        await addHistoryAndSave(
          freshOrder,
          "whatsapp_sent",
          "MD Sir approval WhatsApp sent to salesperson and Sonia"
        );
      } catch (waError) {
        console.log("MD APPROVAL WHATSAPP ERROR =>", waError.message);

        await addHistoryAndSave(
          freshOrder,
          "failed",
          `MD Sir approval WhatsApp failed: ${waError.message}`
        );
      }
    });
  });

  return approvedOrder;
};

// ========================================
// MANAGER / MD HOLD
// MD can hold directly from pending_admin_review
// OR after Sonia approval from pending_manager_approval.
// After MD hold, delete button can appear only for super_admin.
// ========================================
const rejectSalesOrderByManager = async (
  salesOrderId,
  rejectionComment,
  managerData
) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId).populate(
      "salesPersonId",
      "name email mobileNumber whatsappNumber"
    );

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    if (
      !["pending_admin_review", "pending_manager_approval", "rejected_by_admin"].includes(
        salesOrder.approvalStatus
      )
    ) {
      throw new Error("Sales order is not pending MD Sir review.");
    }

    const wasDirectMdHold = ["pending_admin_review", "rejected_by_admin"].includes(salesOrder.approvalStatus);
    salesOrder.$where = { approvalStatus: salesOrder.approvalStatus };

    salesOrder.approvalStatus = "rejected_by_manager";
    salesOrder.isEditableBySalesPerson = true;

    salesOrder.managerApproval = {
      ...salesOrder.managerApproval,
      rejectedAt: new Date(),
      managerId: managerData.managerId,
      managerName: managerData.managerName || "MD Sir",
      managerEmail: managerData.managerEmail,
      rejectionComment,
      directHold: wasDirectMdHold,
    };

    salesOrder.approvalHistory.push({
      actionBy: managerData.managerId,
      role: "manager",
      action: wasDirectMdHold
        ? "manager_direct_rejected"
        : "manager_rejected",
      comment: rejectionComment,
    });

    await salesOrder.save();

    await safeCreateNotification({
      module: "sales_order",
      event: "manager_rejected",
      title: "Sales Order Put on Hold by MD Sir",
      message: `${salesOrder.companyName} sales order was put on hold by MD Sir`,
      priority: "urgent",
      targetUserIds: [salesOrder.salesPersonId],
      targetRoles: ["admin"],
      createdBy: managerData.managerId || null,
      referenceId: salesOrder._id,
      referenceModel: "SalesOrder",
      actionUrl: "/dashboard#sales-order",
      meta: {
        companyName: salesOrder.companyName,
        poNumber: salesOrder.poNumber,
        rejectionComment,
        managerName: managerData.managerName || "MD Sir",
        directHold: wasDirectMdHold,
      },
    });

    setImmediate(() => {
      enqueueWhatsapp(async () => {
        const freshOrder = await SalesOrder.findById(salesOrder._id).populate(
          "salesPersonId",
          "name email mobileNumber whatsappNumber"
        );

        if (!freshOrder) return;

        try {
          await sendMdHoldToSalesPersonAndAdminWhatsapp(
            freshOrder,
            rejectionComment
          );

          await addHistoryAndSave(
            freshOrder,
            "whatsapp_sent",
            "MD Sir hold WhatsApp sent to salesperson and Sonia"
          );
        } catch (waError) {
          console.log("MD HOLD WHATSAPP ERROR =>", waError.message);

          await addHistoryAndSave(
            freshOrder,
            "failed",
            `MD Sir hold WhatsApp failed: ${waError.message}`
          );
        }
      });
    });

    return salesOrder;
  } catch (error) {
    throw error;
  }
};


// ========================================
// ADD SALES ORDER DISCUSSION MESSAGE
//
// Allowed:
// - admin
// - super_admin / MD
// - salesperson who owns the Sales Order
//
// Allowed while:
// - pending admin review
// - pending manager approval
// - admin hold
// - manager hold
//
// Closed only after final approval.
//
// IMPORTANT:
// This function NEVER changes approvalStatus.
// This function NEVER changes isEditableBySalesPerson.
// ========================================
const addSalesOrderComment = async (
  salesOrderId,
  message,
  loggedInUser
) => {
  try {
    const cleanMessage = String(message || "").trim();

    if (!cleanMessage) {
      throw new Error("Comment is required.");
    }

    const salesOrder = await SalesOrder.findOne({
      _id: salesOrderId,
      isActive: { $ne: false },
    }).populate(
      "salesPersonId",
      "name email mobileNumber whatsappNumber"
    );

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    // ========================================
    // DISCUSSION CLOSES ONLY AFTER APPROVAL
    // ========================================
    if (salesOrder.approvalStatus === "approved") {
      throw new Error(
        "Discussion is closed because the sales order is already approved."
      );
    }

    const userId =
      loggedInUser._id ||
      loggedInUser.id;

    const role = loggedInUser.role;

    // ========================================
    // ACCESS CHECK
    // ========================================
    const isAdmin =
      role === "admin";

    const isManager =
      role === "super_admin";

    const isSalesPerson =
      String(salesOrder.salesPersonId?._id || salesOrder.salesPersonId) ===
      String(userId);

    if (!isAdmin && !isManager && !isSalesPerson) {
      throw new Error(
        "You are not allowed to comment on this sales order."
      );
    }

    // ========================================
    // NORMALIZE ROLE FOR DISCUSSION
    // ========================================
    let senderRole = "salesperson";

    if (isAdmin) {
      senderRole = "admin";
    } else if (isManager) {
      senderRole = "manager";
    }

    const senderName =
      loggedInUser.name ||
      (senderRole === "manager"
        ? "MD Sir"
        : senderRole === "admin"
        ? "Admin"
        : salesOrder.salesPersonName || "Salesperson");

    // ========================================
    // ADD CHRONOLOGICAL MESSAGE
    // ========================================
    salesOrder.managementDiscussion.push({
      senderId: userId,
      senderName,
      senderRole,
      message: cleanMessage,
    });

    // ========================================
    // APPROVAL HISTORY
    // ========================================
    salesOrder.approvalHistory.push({
      actionBy: userId,
      role: senderRole,
      action:
        senderRole === "salesperson"
          ? "salesperson_comment"
          : "management_comment",
      comment: cleanMessage,
    });

    /*
     * VERY IMPORTANT:
     *
     * DO NOT SET:
     * salesOrder.approvalStatus
     *
     * DO NOT SET:
     * salesOrder.isEditableBySalesPerson
     *
     * If order is on HOLD, it stays on HOLD and remains editable.
     * If order is pending, it stays pending and remains non-editable.
     */

    await salesOrder.save();

    // ========================================
    // NOTIFICATION
    // ========================================
    if (senderRole === "salesperson") {
      await safeCreateNotification({
        module: "sales_order",
        event: "salesperson_comment",
        title: "Salesperson Comment on Sales Order",
        message: `${senderName} commented on sales order for ${salesOrder.companyName}`,
        priority: "high",

        targetRoles: [
          "admin",
          "super_admin",
        ],

        createdBy: userId,

        referenceId: salesOrder._id,
        referenceModel: "SalesOrder",

        actionUrl:
          "/dashboard#sales-order",

        meta: {
          companyName:
            salesOrder.companyName,

          poNumber:
            salesOrder.poNumber,

          salesPersonName:
            salesOrder.salesPersonName,

          comment:
            cleanMessage,
        },
      });
    } else {
      await safeCreateNotification({
        module: "sales_order",
        event: "management_comment",
        title: "Management Comment on Sales Order",
        message: `${senderName} commented on sales order for ${salesOrder.companyName}`,
        priority: "high",

        targetUserIds: [
          salesOrder.salesPersonId?._id ||
            salesOrder.salesPersonId,
        ],

        createdBy: userId,

        referenceId:
          salesOrder._id,

        referenceModel:
          "SalesOrder",

        actionUrl:
          "/dashboard#sales-order",

        meta: {
          companyName:
            salesOrder.companyName,

          poNumber:
            salesOrder.poNumber,

          senderName,

          senderRole,

          comment:
            cleanMessage,
        },
      });
    }

    // ========================================
    // WHATSAPP
    // ========================================
    const savedOrderId =
      salesOrder._id;

    setImmediate(() => {
      enqueueWhatsapp(async () => {
        const freshOrder =
          await SalesOrder.findById(
            savedOrderId
          ).populate(
            "salesPersonId",
            "name email mobileNumber whatsappNumber"
          );

        if (!freshOrder) {
          return;
        }

        try {
          if (senderRole === "salesperson") {
            await sendSalesPersonCommentToManagementWhatsapp(
              freshOrder,
              cleanMessage
            );
          } else {
            await sendManagementCommentToSalesPersonWhatsapp(
              freshOrder,
              cleanMessage,
              senderName
            );
          }

          await addHistoryAndSave(
            freshOrder,
            "whatsapp_group_sent",
            senderRole === "salesperson"
              ? "Salesperson comment WhatsApp sent to management"
              : `${senderName} comment WhatsApp sent to salesperson`
          );
        } catch (waError) {
          console.log(
            "SALES ORDER COMMENT WHATSAPP ERROR =>",
            waError.message
          );

          await addHistoryAndSave(
            freshOrder,
            "failed",
            `Sales order comment WhatsApp failed: ${waError.message}`
          );
        }
      });
    });

    return salesOrder;
  } catch (error) {
    throw error;
  }
};


// ========================================
// GET SALES ORDER DISCUSSION HISTORY
//
// Allowed:
// - admin
// - super_admin / MD
// - salesperson who owns the Sales Order
//
// Approved orders:
// - discussion can still be viewed
// - new comments cannot be added
// ========================================
const getSalesOrderComments = async (
  salesOrderId,
  loggedInUser
) => {
  try {
    const salesOrder = await SalesOrder.findOne({
      _id: salesOrderId,
      isActive: { $ne: false },
    }).populate(
      "salesPersonId",
      "name email mobileNumber whatsappNumber"
    );

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    const userId =
      loggedInUser._id ||
      loggedInUser.id;

    const role = loggedInUser.role;

    const isAdmin =
      role === "admin";

    const isManager =
      role === "super_admin";

    const isSalesPerson =
      String(
        salesOrder.salesPersonId?._id ||
        salesOrder.salesPersonId
      ) === String(userId);

    if (
      !isAdmin &&
      !isManager &&
      !isSalesPerson
    ) {
      throw new Error(
        "You are not allowed to view comments on this sales order."
      );
    }

    return salesOrder.managementDiscussion || [];
  } catch (error) {
    throw error;
  }
};

const updatePdfDetails = async (salesOrderId, pdfData) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId);

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    salesOrder.pdf = {
      generated: true,
      fileName: pdfData.fileName,
      filePath: pdfData.filePath,
      fileUrl: pdfData.fileUrl,
      generatedAt: new Date(),
    };

    salesOrder.approvalHistory.push({
      role: "system",
      action: "pdf_generated",
      comment: "PDF generated successfully",
    });

    const updatedOrder = await salesOrder.save();

    return updatedOrder;
  } catch (error) {
    throw error;
  }
};

// ========================================
// UPDATE WHATSAPP STATUS
// ========================================
const updateWhatsappGroupStatus = async (salesOrderId, whatsappData) => {
  try {
    const salesOrder = await SalesOrder.findById(salesOrderId);

    if (!salesOrder) {
      throw new Error("Sales order not found");
    }

    salesOrder.whatsappGroupStatus = {
      ...salesOrder.whatsappGroupStatus,
      sent: true,
      sentAt: new Date(),
      messageId: whatsappData.messageId,
    };

    salesOrder.approvalHistory.push({
      role: "system",
      action: "whatsapp_group_sent",
      comment: "PDF sent to WhatsApp group",
    });

    const updatedOrder = await salesOrder.save();

    return updatedOrder;
  } catch (error) {
    throw error;
  }
};

// ========================================
// DELETE SALES ORDER
// ========================================
const deleteSalesOrder = async (salesOrderId, user) => {
  const isSuperAdmin = user?.role === "super_admin";

  if (!isSuperAdmin) {
    throw new Error("Only super admin can delete sales order.");
  }

  const order = await SalesOrder.findById(salesOrderId);

  if (!order) {
    throw new Error("Sales order not found.");
  }

  const allowedDeleteStatuses = [
    "rejected_by_admin",
    "rejected_by_manager",
  ];

  if (!allowedDeleteStatuses.includes(order.approvalStatus)) {
    throw new Error(
      "Only Admin hold or MD hold/rejected sales orders can be deleted."
    );
  }

  order.isActive = false;
  order.deletedAt = new Date();
  order.deletedBy = user._id || user.id;

  await order.save();

  return order;
};

// ========================================
// OLD EMAIL-LINK APPROVAL ROUTES
// Kept for route compatibility.
// No email is sent from this service now.
// ========================================
// const approveSalesOrderFromEmail = async (salesOrderId, token) => {
//   const salesOrder = await SalesOrder.findById(salesOrderId).populate(
//     "salesPersonId",
//     "name email mobileNumber whatsappNumber"
//   );

//   if (!salesOrder) {
//     throw new Error("Sales order not found");
//   }

//   if (salesOrder.approvalStatus !== "pending_manager_approval") {
//     throw new Error("Sales order is not pending md sir approval");
//   }

//   if (salesOrder.managerEmailApproval?.token !== token) {
//     throw new Error("Invalid approval link");
//   }

//   const approvedOrder = await finalApprovalService.finalApproveSalesOrder(
//     salesOrder,
//     {
//       managerName: "MD Sir",
//       managerEmail: process.env.MANAGER_EMAIL,
//       managerId: null,
//     },
//     "email"
//   );

//   await safeCreateNotification({
//     module: "sales_order",
//     event: "manager_approved",
//     title: "Sales Order Approved by MD Sir",
//     message: `${approvedOrder.companyName} sales order has been finally approved by MD Sir`,
//     priority: "high",
//     targetUserIds: [approvedOrder.salesPersonId || salesOrder.salesPersonId],
//     targetRoles: ["admin"],
//     createdBy: null,
//     referenceId: approvedOrder._id,
//     referenceModel: "SalesOrder",
//     actionUrl: "/dashboard#sales-order",
//     meta: {
//       companyName: approvedOrder.companyName,
//       poNumber: approvedOrder.poNumber,
//       salesPersonName: approvedOrder.salesPersonName,
//       managerName: "MD Sir",
//       source: "email_link",
//     },
//   });

//   setImmediate(() => {
//     enqueueWhatsapp(async () => {
//       const freshOrder = await SalesOrder.findById(approvedOrder._id).populate(
//         "salesPersonId",
//         "name email mobileNumber whatsappNumber"
//       );

//       if (!freshOrder) return;

//       try {
//         await sendMdApprovedToSalesPersonAndAdminWhatsapp(freshOrder);

//         await addHistoryAndSave(
//           freshOrder,
//           "whatsapp_sent",
//           "MD Sir approval WhatsApp sent to salesperson and Sonia from old email link"
//         );
//       } catch (waError) {
//         console.log("EMAIL LINK MD APPROVAL WHATSAPP ERROR =>", waError.message);

//         await addHistoryAndSave(
//           freshOrder,
//           "failed",
//           `Email link MD approval WhatsApp failed: ${waError.message}`
//         );
//       }
//     });
//   });

//   return approvedOrder;
// };

// const rejectSalesOrderFromEmail = async (
//   salesOrderId,
//   token,
//   rejectionComment
// ) => {
//   const salesOrder = await SalesOrder.findById(salesOrderId).populate(
//     "salesPersonId",
//     "name email mobileNumber whatsappNumber"
//   );

//   if (!salesOrder) {
//     throw new Error("Sales order not found");
//   }

//   if (salesOrder.approvalStatus !== "pending_manager_approval") {
//     throw new Error("Sales order is not pending md sir approval");
//   }

//   if (salesOrder.managerEmailApproval?.token !== token) {
//     throw new Error("Invalid rejection link");
//   }

//   const rejectedOrder = await finalApprovalService.holdSalesOrderByMd(
//     salesOrder,
//     rejectionComment,
//     {
//       managerName: "MD Sir",
//       managerEmail: process.env.MANAGER_EMAIL,
//       managerId: null,
//     },
//     "email"
//   );

//   await safeCreateNotification({
//     module: "sales_order",
//     event: "manager_rejected",
//     title: "Sales Order Put on Hold by MD Sir",
//     message: `${rejectedOrder.companyName} sales order was put on hold by MD Sir`,
//     priority: "urgent",
//     targetUserIds: [rejectedOrder.salesPersonId || salesOrder.salesPersonId],
//     targetRoles: ["admin"],
//     createdBy: null,
//     referenceId: rejectedOrder._id,
//     referenceModel: "SalesOrder",
//     actionUrl: "/dashboard#sales-order",
//     meta: {
//       companyName: rejectedOrder.companyName,
//       poNumber: rejectedOrder.poNumber,
//       rejectionComment,
//       managerName: "MD Sir",
//       source: "email_link",
//     },
//   });

//   setImmediate(() => {
//     enqueueWhatsapp(async () => {
//       const freshOrder = await SalesOrder.findById(rejectedOrder._id).populate(
//         "salesPersonId",
//         "name email mobileNumber whatsappNumber"
//       );

//       if (!freshOrder) return;

//       try {
//         await sendMdHoldToSalesPersonAndAdminWhatsapp(
//           freshOrder,
//           rejectionComment
//         );

//         await addHistoryAndSave(
//           freshOrder,
//           "whatsapp_sent",
//           "MD Sir hold WhatsApp sent to salesperson and Sonia from old email link"
//         );
//       } catch (waError) {
//         console.log("EMAIL LINK MD HOLD WHATSAPP ERROR =>", waError.message);

//         await addHistoryAndSave(
//           freshOrder,
//           "failed",
//           `Email link MD hold WhatsApp failed: ${waError.message}`
//         );
//       }
//     });
//   });

//   return rejectedOrder;
// };

module.exports = {
  createSalesOrder,
  generateSalesOrderPdfById,
  getAllSalesOrders,
  getSalesOrderById,
  updateSalesOrder,
  approveSalesOrderByAdmin,
  rejectSalesOrderByAdmin,
  approveSalesOrderByManager,
  rejectSalesOrderByManager,
  getSalesOrderComments,
  addSalesOrderComment,
  updatePdfDetails,
  updateWhatsappGroupStatus,
  deleteSalesOrder,
  // approveSalesOrderFromEmail,
  // rejectSalesOrderFromEmail,
};
