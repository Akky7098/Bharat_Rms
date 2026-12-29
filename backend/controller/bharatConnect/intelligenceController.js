const followUpService = require(
  "../../services/bharatConnect/followUpService"
);

const analyticsService = require(
  "../../services/bharatConnect/communicationAnalyticsService"
);

const {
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
  runLimited,
} = require("./controllerUtils");

/* =========================================================
   BHARAT CONNECT DASHBOARD

   User / Admin => own statistics
   Super Admin => own OR all company statistics
========================================================= */

const getDashboard = asyncHandler(
  async (req, res) => {
    const options = {
      view: view(req),

      from: date(
        req.query.from,

        "from"
      ),

      to: date(
        req.query.to,

        "to"
      ),
    };

    const result = await runLimited(
      "communication_analytics",

      2,

      () =>
        analyticsService.getDashboard(
          req.bharatActor,

          options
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
   CUSTOMER-WISE OVERDUE REPORT
========================================================= */

const getOverdueCustomerReport =
  asyncHandler(
    async (req, res) => {
      const options = {
        view: view(req),

        limit: integer(
          req.query.limit,

          "limit"
        ),
      };

      const result = await runLimited(
        "communication_analytics",

        2,

        () =>
          analyticsService.getOverdueCustomerReport(
            req.bharatActor,

            options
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
   EMPLOYEE COMMUNICATION REPORT

   Super Admin only.
========================================================= */

const getEmployeeReport = asyncHandler(
  async (req, res) => {
    const options = {
      from: date(
        req.query.from,

        "from"
      ),

      to: date(
        req.query.to,

        "to"
      ),
    };

    const result = await runLimited(
      "communication_analytics",

      2,

      () =>
        analyticsService.getEmployeeReport(
          req.bharatActor,

          options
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
   LIST FOLLOW-UPS

   Supports normal pending tasks and overdue tasks.
========================================================= */

const listFollowUps = asyncHandler(
  async (req, res) => {
    const options = {
      view: view(req),

      overdueOnly: boolean(
        req.query.overdueOnly,

        "overdueOnly",

        false
      ),

      ...pagination(req),
    };

    const result =
      await followUpService.listFollowUps(
        req.bharatActor,

        options
      );

    return success(
      req,
      res,
      result
    );
  }
);

/* =========================================================
   CREATE MANUAL FOLLOW-UP
========================================================= */

const createFollowUp = asyncHandler(
  async (req, res) => {
    const input = body(req);

    const payload = {
      mailboxId: id(
        input.mailboxId,

        "mailboxId"
      ),

      title: string(
        input.title,

        "title",

        {
          required: true,
          max: 500,
        }
      ),

      description: string(
        input.description,

        "description",

        {
          max: 5000,
        }
      ),

      dueAt: date(
        input.dueAt,

        "dueAt",

        true
      ),

      priority: choice(
        input.priority,

        "priority",

        [
          "low",
          "normal",
          "high",
          "urgent",
        ],

        "normal"
      ),
    };

    const result =
      await followUpService.createManualFollowUp(
        req.bharatActor,

        payload
      );

    return success(
      req,
      res,
      result,
      201
    );
  }
);

/* =========================================================
   RESOLVE FOLLOW-UP

   An email may already have been addressed
   through a phone call, visit or team discussion.
========================================================= */

const completeFollowUp = asyncHandler(
  async (req, res) => {
    const followUpId = id(
      req.params.followUpId,

      "followUpId"
    );

    const input = body(req);

    const options = {
      view: view(req),

      resolutionType: choice(
        input.resolutionType,

        "resolutionType",

        [
          "phone_call",
          "customer_visit",
          "no_reply_required",
          "resolved_by_team",
          "manual",
        ],

        "manual"
      ),

      resolutionNote: string(
        input.resolutionNote,

        "resolutionNote",

        {
          max: 2000,
        }
      ),
    };

    const result =
      await followUpService.completeFollowUp(
        req.bharatActor,

        followUpId,

        options
      );

    return success(
      req,
      res,
      result
    );
  }
);

module.exports = {
  getDashboard,
  getOverdueCustomerReport,
  getEmployeeReport,

  listFollowUps,
  createFollowUp,
  completeFollowUp,
};