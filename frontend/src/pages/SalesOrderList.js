import OrderTrackingMultiFilter from "./orderTracking/components/OrderTrackingMultiFilter";
import { getSteelFilterOptions } from "./orderTracking/steelGradeFilters";
import MobilePageSearch from "../components/MobilePageSearch";
import { getSalesOrderPeriods } from "../utils/salesOrderPeriods";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getAllSalesOrders,
  getSalesPersons,
  approveSalesOrderByAdmin,
  rejectSalesOrderByAdmin,
  approveSalesOrderByManager,
  rejectSalesOrderByManager,
  getSalesOrderComments,
  addSalesOrderComment,
  deleteSalesOrder,
} from "../services/salesOrderService";
import "./SalesOrderList.css";
import "./SalesOrderPremium.css";
import { ArrowLeft, RefreshCw, Plus, SlidersHorizontal } from "lucide-react";
import SalesOrderForm from "./SalesOrderForm";

const BACKEND_URL =
  process.env.REACT_APP_BACKEND_URL ||
  "https://bharatspecialsteels.bharatspecialsteels.com";

const SalesOrderList = ({ dashboardFilters }) => {
  const user = JSON.parse(localStorage.getItem("user") || "{}");

 const userRole = String(user?.role || "")
  .trim()
  .toLowerCase()
  .replace(/\s+/g, "_");

const isAdmin = userRole === "admin";
const isManager = userRole === "super_admin";
const isSalesPerson = userRole === "user";
  const canViewSalesPersonFilter = isAdmin || isManager;

  const [salesOrders, setSalesOrders] = useState([]);
  const [gradeCatalog, setGradeCatalog] = useState({});
  const [availableGrades, setAvailableGrades] = useState(null);
  const gradeOptions = useMemo(() => [...new Set([
    ...(availableGrades || getSteelFilterOptions(gradeCatalog, "").grades),
    "RCS", "S60QL", "S690QL",
  ])].sort().map(value => [value, value]), [gradeCatalog, availableGrades]);
  const renderGradeFilter = () => <div className="sales-grade-filter"><OrderTrackingMultiFilter value={filters.grade || ""} onChange={grade => setFilters(previous => ({ ...previous, grade, page: 1 }))} options={gradeOptions} allLabel="All grades" singular="grade" plural="grades" label="Grades" /></div>;
  const [salesPersons, setSalesPersons] = useState([]);
  const salesRequest = useRef(0);
  const invalidateSalesRequest = useCallback(() => { salesRequest.current++; }, []);
  const [selectedInsightCard, setSelectedInsightCard] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [editOrder, setEditOrder] = useState(null);
    const [activeTab, setActiveTab] = useState(
    dashboardFilters?.approvalTab || "approved"
  );
  const [actionSubmitting, setActionSubmitting] = useState(false);
  const [iosRefreshing, setIosRefreshing] = useState(false);
   const [showIosFilters, setShowIosFilters] =
  useState(false);



const [selectedOrderDetail, setSelectedOrderDetail] =
  useState(null);
  useLayoutEffect(() => {
  document.body.classList.add("sales-order-browser-scroll-page");

  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;

  const main = document.querySelector(".main");
  if (main) {
    main.scrollTop = 0;
  }

  const dashboardMain = document.querySelector(".dashboard-main");
  if (dashboardMain) {
    dashboardMain.scrollTop = 0;
  }

  return () => {
    document.body.classList.remove("sales-order-browser-scroll-page");
  };
}, []);
  const [approvalModal, setApprovalModal] = useState({
  open: false,
  type: "",
  orderId: null,
});

const [rejectionComment, setRejectionComment] = useState("");

const [discussionModal, setDiscussionModal] = useState({
  open: false,
  order: null,
});

const [discussionComments, setDiscussionComments] = useState([]);
const [discussionComment, setDiscussionComment] = useState("");
const [discussionLoading, setDiscussionLoading] = useState(false);
const [discussionSending, setDiscussionSending] = useState(false);
const [discussionError, setDiscussionError] = useState("");

  const [pagination, setPagination] = useState({
    currentPage: 1,
    totalPages: 1,
    totalRecords: 0,
    limit:30,
  });
  const [salesSummary, setSalesSummary] = useState({
  todayApproved: {
    totalApprovedOrders: 0,
    totalApprovedValue: 0,
  },
  monthApproved: { totalApprovedOrders: 0, totalApprovedValue: 0 },
  filteredApproved: {
    totalApprovedOrders: 0,
    totalApprovedValue: 0,
  },
});
    const [filters, setFilters] = useState(() => ({
  page: 1,
  limit: 30,

  companyName:
    dashboardFilters?.companyName ||
    "",

  fromDate:
    dashboardFilters?.fromDate || "",

  toDate:
    dashboardFilters?.toDate || "",

  salesPersonId:
    dashboardFilters?.salesPersonId ||
    "",

  approvalTab:
    dashboardFilters?.approvalTab ||
    "approved",

  grade:
    dashboardFilters?.grade || "",

  status:
    dashboardFilters?.status || "",

  view:
    dashboardFilters?.view || "",

  weekNo:
    dashboardFilters?.weekNo || "",
}));

  

 const isDeleteAction = approvalModal.type === "delete_order";
const isRejectAction = approvalModal.type.includes("reject");
const isApproveAction = approvalModal.type.includes("approve");

const getActionButtonText = () => {
  if (actionSubmitting) {
    if (isDeleteAction) return "Deleting...";
    return isApproveAction ? "Approving..." : "Holding...";
  }

  if (isDeleteAction) return "Yes, Delete";
  return isApproveAction ? "Yes, Approve" : "Hold";
};

  const fetchSalesOrders = useCallback(async () => {
  const request = ++salesRequest.current;
  try {
    const cleanFilters = {};

    Object.keys(filters).forEach((key) => {
      if (filters[key]) cleanFilters[key] = filters[key];
    });

    const response = await getAllSalesOrders(cleanFilters);
    if (request !== salesRequest.current) return;

    const payload = response?.salesOrders
      ? response
      : response?.data?.salesOrders
      ? response.data
      : response;

    setSalesOrders(payload?.salesOrders || payload?.data || []);
    if (payload?.gradeCatalog) setGradeCatalog(payload.gradeCatalog);
    if (Array.isArray(payload?.grades)) setAvailableGrades(payload.grades);

    setSalesSummary({
  todayApproved: payload?.summary?.todayApproved || {
    totalApprovedOrders: 0,
    totalApprovedValue: 0,
  },
  monthApproved: payload?.summary?.monthApproved || payload?.summary?.filteredApproved || { totalApprovedOrders: 0, totalApprovedValue: 0 },
  filteredApproved: payload?.summary?.filteredApproved || {
    totalApprovedOrders: 0,
    totalApprovedValue: 0,
  },
});

    setPagination(
      payload?.pagination || {
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit: 30,
      }
    );
  } catch (error) {
    if (request !== salesRequest.current) return;
    console.log(error);
    alert(error.response?.data?.message || "Failed to load sales orders");
  }
}, [filters]);

    const fetchSalesPersons = useCallback(async () => {
    try {
      const data = await getSalesPersons();
      setSalesPersons(data || []);
    } catch (error) {
      console.log(error);
    }
  }, []);
  

  useEffect(() => {
    fetchSalesOrders();
    return invalidateSalesRequest;
  }, [fetchSalesOrders, invalidateSalesRequest]);


  useEffect(() => {
    if (canViewSalesPersonFilter) {
      fetchSalesPersons();
    }
  }, [canViewSalesPersonFilter, fetchSalesPersons]);

  const visibleOrders = useMemo(() => {
    if (activeTab === "approved") {
      return salesOrders.filter((order) => order.approvalStatus === "approved");
    }

    return salesOrders.filter((order) => order.approvalStatus !== "approved");
  }, [salesOrders, activeTab]);

  // const stats = useMemo(() => {
  //   return {
  //     total: pagination.totalRecords || salesOrders.length,
  //     approved: salesOrders.filter((x) => x.approvalStatus === "approved")
  //       .length,
  //     pending: salesOrders.filter((x) => x.approvalStatus !== "approved")
  //       .length,
  //   };
  // }, [salesOrders, pagination]);

  const iosRefreshAll = async () => {
    try {
      setIosRefreshing(true);
      await fetchSalesOrders();
    } finally {
      setIosRefreshing(false);
    }
  };

  const handleFilterChange = (e) => {
    const { name, value } = e.target;

    setFilters((prev) => {
      const updated = {
        ...prev,
        [name]: value,
        page: 1,
      };

      if (name === "fromDate") {
        updated.toDate = "";
      }

      return updated;
    });
  };

   const clearFilters = () => {
    setSelectedInsightCard(null);
    setFilters({
      page: 1,
      limit: 30,
      companyName: "",
      fromDate: "",
      toDate: "",
      salesPersonId: "",
      approvalTab: activeTab,
      grade: "",
      status: "",
      view: "",
      weekNo: "",
    });
  };

  const goToPage = (page) => {
    setFilters((prev) => ({
      ...prev,
      page,
    }));
  };

  const prevPage = () => {
    if (pagination.currentPage > 1) {
      goToPage(pagination.currentPage - 1);
    }
  };

  const nextPage = () => {
    if (pagination.currentPage < pagination.totalPages) {
      goToPage(pagination.currentPage + 1);
    }
  };

  const getPageNumbers = () => {
    const total = pagination.totalPages || 1;
    const current = pagination.currentPage || 1;

    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    if (current <= 4) return [1, 2, 3, 4, 5, "...", total];
    if (current >= total - 3) {
      return [1, "...", total - 4, total - 3, total - 2, total - 1, total];
    }

    return [1, "...", current - 1, current, current + 1, "...", total];
  };

 const getListDate = order => order.approvalStatus === "approved"
  ? order.managerApproval?.approvedAt || order.orderDate || order.createdAt
  : order.orderDate || order.createdAt;

 const formatDateTimeParts = (date) => {
  if (!date) {
    return {
      date: "-",
      time: "-",
    };
  }

  const d = new Date(date);

  return {
    date: d.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    }),

    time: d.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    }),
  };
};
  const formatCurrency = (amount) => {
    if (!amount) return "-";
    return Number(amount).toLocaleString("en-IN");
  };
   const formatSummaryCurrency = (amount) => {
  return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
};
  const formatPaymentTerms = (value) => {
    if (!value) return "-";
    return String(value).replaceAll("_", " ").toUpperCase();
  };

  const formatStatus = (status) => {
    const map = {
      approved: "APPROVED",
      pending_admin_review: "PENDING SONIA REVIEW",
      pending_manager_approval: "PENDING MD SIR APPROVAL",
      rejected_by_admin: "HOLD BY SONIA",
      rejected_by_manager: "HOLD BY MD SIR",
    };

    return map[status] || String(status || "-").replaceAll("_", " ").toUpperCase();
  };

  const getStatusMeta = (status) => {
    if (status === "approved") {
      return { bg: "#dcfce7", color: "#166534", border: "#16a34a" };
    }

    if (status === "rejected_by_admin" || status === "rejected_by_manager") {
      return { bg: "#fee2e2", color: "#991b1b", border: "#dc2626" };
    }

    return { bg: "#fef3c7", color: "#92400e", border: "#facc15" };
  };

  const getHoldComment = (order) => {
    if (!order) return "";

    if (order.approvalStatus === "rejected_by_manager") {
      return (
        order.managerApproval?.rejectionComment ||
        order.managerRejectionComment ||
        order.rejectionComment ||
        ""
      );
    }

    if (order.approvalStatus === "rejected_by_admin") {
      return (
        order.adminApproval?.rejectionComment ||
        order.adminRejectionComment ||
        order.rejectionComment ||
        ""
      );
    }

    return "";
  };

  const getPdfUrl = (order) => {
    const fileUrl =
      order.pdf?.fileUrl ||
      order.finalSalesOrderPackage?.fileUrl ||
      order.preShipmentInspectionPdf?.fileUrl;

    if (!fileUrl) return "";

    const fullUrl = fileUrl.startsWith("http")
      ? fileUrl
      : `${BACKEND_URL.replace(/\/$/, "")}${
          fileUrl.startsWith("/") ? fileUrl : `/${fileUrl}`
        }`;

    return `${fullUrl}?t=${order.updatedAt || Date.now()}`;
  };

  const canEditOrder = (order) => {
    return (
      isSalesPerson &&
      (order.approvalStatus === "rejected_by_admin" ||
        order.approvalStatus === "rejected_by_manager" ||
        order.isEditableBySalesPerson === true)
    );
  };

  const canAdminApproveReject = (order) => {
    return isAdmin && order.approvalStatus === "pending_admin_review";
  };

 const canManagerApproveReject = (order) => {
  const status = String(order?.approvalStatus || "").trim();

  return (
    isManager &&
    ["pending_admin_review", "pending_manager_approval", "rejected_by_admin"].includes(status)
  );
};

const canViewDiscussion = (order) => {
  if (!order) return false;

  // Once finally approved, discussion is closed and hidden.
  if (order.approvalStatus === "approved") {
    return false;
  }

  return isAdmin || isManager || isSalesPerson;
};

const canWriteDiscussion = (order) => {
  if (!order) return false;

  // Final approval closes new comments, but history remains visible.
  if (order.approvalStatus === "approved") {
    return false;
  }

  return isAdmin || isManager || isSalesPerson;
};

const getDiscussionCount = (order) => {
  if (!order) return 0;

  if (Array.isArray(order.comments)) return order.comments.length;
  if (Array.isArray(order.discussion)) return order.discussion.length;
  if (Array.isArray(order.managementComments)) {
    return order.managementComments.length;
  }

  return Number(
    order.commentCount ||
      order.commentsCount ||
      order.discussionCount ||
      0
  );
};


const getLatestDiscussionComment = (order) => {
  if (!order) return null;

  const comments =
    order.managementDiscussion ||
    order.comments ||
    order.discussion ||
    order.managementComments ||
    [];

  if (!Array.isArray(comments) || comments.length === 0) {
    return null;
  }

  return comments[comments.length - 1];
};

const canDeleteOrder = (order) => {
  const status = String(order?.approvalStatus || "").trim();

  return (
    isManager &&
    ["rejected_by_admin", "rejected_by_manager"].includes(status)
  );
};
 
  const handleAdminApprove = (orderId) => {
    if (actionSubmitting) return;

    setApprovalModal({
      open: true,
      type: "admin_approve",
      orderId,
    });
  };

  const handleAdminReject = (orderId) => {
    if (actionSubmitting) return;

    setApprovalModal({
      open: true,
      type: "admin_reject",
      orderId,
    });
    setRejectionComment("");
  };

  const handleManagerApprove = (orderId) => {
    if (actionSubmitting) return;

    setApprovalModal({
      open: true,
      type: "manager_approve",
      orderId,
    });
  };

  const handleManagerReject = (orderId) => {
    if (actionSubmitting) return;

    setApprovalModal({
      open: true,
      type: "manager_reject",
      orderId,
    });
    setRejectionComment("");
  };

  const normalizeDiscussionResponse = (response) => {
  const payload = response?.data || response || {};

  if (Array.isArray(payload)) return payload;

  return (
    payload.comments ||
    payload.discussion ||
    payload.salesOrder?.comments ||
    payload.salesOrder?.discussion ||
    []
  );
};

const openDiscussion = async (order) => {
  if (!order || !canViewDiscussion(order)) return;

  setDiscussionModal({
    open: true,
    order,
  });

  setDiscussionComments([]);
  setDiscussionComment("");
  setDiscussionError("");
  setDiscussionLoading(true);

  try {
    const response = await getSalesOrderComments(order._id);
    setDiscussionComments(normalizeDiscussionResponse(response));
  } catch (error) {
    console.error(error);
    setDiscussionError(
      error.response?.data?.message || "Unable to load comments."
    );
  } finally {
    setDiscussionLoading(false);
  }
};

const closeDiscussion = () => {
  if (discussionSending) return;

  setDiscussionModal({
    open: false,
    order: null,
  });

  setDiscussionComments([]);
  setDiscussionComment("");
  setDiscussionError("");
  setDiscussionLoading(false);
};

const submitDiscussionComment = async () => {
  if (discussionSending) return;

  const order = discussionModal.order;
  const comment = String(discussionComment || "").trim();

  if (!order) return;

  if (!canWriteDiscussion(order)) {
    alert("Comments are read-only after final approval.");
    return;
  }

  if (!comment) {
    alert("Please enter a comment.");
    return;
  }

  try {
    setDiscussionSending(true);
    setDiscussionError("");

    const response = await addSalesOrderComment(order._id, comment);
    const payload = response?.data || response || {};

    const returnedComments =
      payload.comments ||
      payload.discussion ||
      payload.salesOrder?.comments ||
      payload.salesOrder?.discussion;

    if (Array.isArray(returnedComments)) {
      setDiscussionComments(returnedComments);
    } else if (payload.comment) {
      setDiscussionComments((previous) => [
        ...previous,
        payload.comment,
      ]);
    } else {
      const refreshed = await getSalesOrderComments(order._id);
      setDiscussionComments(normalizeDiscussionResponse(refreshed));
    }

    setDiscussionComment("");
    await fetchSalesOrders();
  } catch (error) {
    console.error(error);
    setDiscussionError(
      error.response?.data?.message || "Failed to send comment."
    );
  } finally {
    setDiscussionSending(false);
  }
};

const getCommentUserName = (comment) => {
  if (!comment) return "User";

  const role = String(
    comment?.senderRole ||
      comment?.role ||
      comment?.userRole ||
      comment?.createdByRole ||
      comment?.user?.role ||
      comment?.createdBy?.role ||
      ""
  )
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");

  // Manager = MD Sir
  if (role === "manager" || role === "super_admin") {
    return "MD Sir";
  }

  // Admin = Sonia
  if (role === "admin") {
    return "Sonia";
  }

  // Sales person = actual user's name from API
  if (role === "user") {
    return (
      comment?.senderName ||
      comment?.userName ||
      comment?.createdByName ||
      comment?.salesPersonName ||
      comment?.user?.name ||
      comment?.createdBy?.name ||
      comment?.createdByUser?.name ||
      comment?.name ||
      "Sales Person"
    );
  }

  // Fallback for old comments
  return (
    comment?.senderName ||
    comment?.userName ||
    comment?.createdByName ||
    comment?.salesPersonName ||
    comment?.user?.name ||
    comment?.createdBy?.name ||
    comment?.createdByUser?.name ||
    comment?.name ||
    "User"
  );
};

const getCommentRole = (comment) => {
  const role = String(
    comment?.senderRole ||
      comment?.role ||
      comment?.userRole ||
      comment?.createdByRole ||
      comment?.user?.role ||
      comment?.createdBy?.role ||
      ""
  )
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");

  if (role === "manager" || role === "super_admin") {
    return "MD SIR";
  }

  if (role === "admin") {
    return "ADMIN";
  }

  if (role === "user") {
    return "SALES PERSON";
  }

  return role ? role.replaceAll("_", " ").toUpperCase() : "";
};

const getCommentText = (comment) => {
  return comment?.comment || comment?.message || comment?.text || "";
};

const getCommentDate = (comment) => {
  return comment?.createdAt || comment?.date || comment?.commentedAt || "";
};

const isOwnComment = (comment) => {
  const loggedUserId = String(user?._id || user?.id || "");

  const commentUserId = String(
    comment?.senderId ||
      comment?.userId ||
      comment?.createdBy?._id ||
      comment?.createdBy ||
      comment?.user?._id ||
      ""
  );

  return Boolean(
    loggedUserId &&
      commentUserId &&
      loggedUserId === commentUserId
  );
};

const formatCommentDate = (date) => {
  if (!date) return "";

  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";

  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
};

  const closeApprovalModal = () => {
    if (actionSubmitting) return;

    setApprovalModal({
      open: false,
      type: "",
      orderId: null,
    });
    setRejectionComment("");
  };

  const submitApprovalAction = async () => {
    if (actionSubmitting) return;

    try {
      if (approvalModal.type.includes("reject") && !rejectionComment.trim()) {
        alert("Please enter hold reason");
        return;
      }

      setActionSubmitting(true);

      if (approvalModal.type === "admin_approve") {
        await approveSalesOrderByAdmin(approvalModal.orderId);
        alert("Sales order approved and sent to md sir.");
      }

      if (approvalModal.type === "admin_reject") {
        await rejectSalesOrderByAdmin(approvalModal.orderId, {
          rejectionComment: rejectionComment.trim(),
        });
        alert("Sales order put on hold by sonia.");
      }

      if (approvalModal.type === "manager_approve") {
        await approveSalesOrderByManager(approvalModal.orderId);
        alert("Sales order finally approved.");
      }

      if (approvalModal.type === "manager_reject") {
        await rejectSalesOrderByManager(approvalModal.orderId, {
          rejectionComment: rejectionComment.trim(),
        });
        alert("Sales order put on hold by md sir.");
      }
      if (approvalModal.type === "delete_order") {
  await deleteSalesOrder(approvalModal.orderId);
  alert("Sales order deleted successfully.");
}
      closeApprovalModal();
      fetchSalesOrders();
    } catch (error) {
      alert(error.response?.data?.message || "Action failed");
    } finally {
      setActionSubmitting(false);
    }
  };

  const openEditForm = (order) => {
    setEditOrder(order);
    setShowForm(true);
  };

  const openNewForm = () => {
    setEditOrder(null);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditOrder(null);
  };

  const goDashboardModules = () => {
    if (window.__goDashboardHome) {
      window.__goDashboardHome();
    } else {
      window.location.href = "/dashboard#dashboard";
    }
  };

const renderStatusBlock = (order) => {
  const holdComment = getHoldComment(order);
  const latestComment = getLatestDiscussionComment(order);

  return (
    <>
      <span className={`status-pill ${order.approvalStatus}`}>
        {formatStatus(order.approvalStatus)}
      </span>

      {holdComment && (
        <div className="hold-comment-text">
          <strong>Hold:</strong> {holdComment}
        </div>
      )}

      {latestComment && order.approvalStatus !== "approved" && (
        <div
          className="sales-latest-comment"
          title={getCommentText(latestComment)}
        >
          <span className="sales-latest-comment-label">
            💬 {getCommentUserName(latestComment)}:
          </span>

          <span className="sales-latest-comment-text">
            {getCommentText(latestComment)}
          </span>
        </div>
      )}
    </>
  );
};


 const handleDeleteSalesOrder = (order) => {
  if (!canDeleteOrder(order)) {
    alert("Only super admin can delete hold sales orders.");
    return;
  }

  setApprovalModal({
    open: true,
    type: "delete_order",
    orderId: order._id,
    companyName: order.companyName || "this company",
  });
};
const openOrderDetail = (order) => {
  if (!order) return;
  setSelectedOrderDetail(order);
};

const closeOrderDetail = () => {
  setSelectedOrderDetail(null);
};

const stopRowClick = (e) => {
  e.stopPropagation();
};

const filterApprovedPeriod = (period, card) => {
  const dates = getSalesOrderPeriods()[period];
  setSelectedInsightCard(card);
  setActiveTab("approved");
  setFilters(previous => ({ ...previous, ...dates, page: 1, approvalTab: "approved" }));
};
const filterTodayOrders = card => filterApprovedPeriod("today", card);
const filterCurrentMonthOrders = card => filterApprovedPeriod("month", card);
const isInsightSelected = card => {
  if (selectedInsightCard !== card || activeTab !== "approved") return false;
  const period = getSalesOrderPeriods()[card.startsWith("today") ? "today" : "month"];
  return filters.fromDate === period.fromDate && filters.toDate === period.toDate;
};

const renderOrderActions = (order, mode = "desktop") => {
  const pdfUrl = getPdfUrl(order);

  return (
    <>
      {mode === "ios" && pdfUrl && (
        <a
          className="ios-sales-pdf-btn"
          href={pdfUrl}
          target="_blank"
          rel="noreferrer"
        >
          Open PDF
        </a>
      )}

      {canEditOrder(order) && (
        <button
          className={mode === "ios" ? "ios-sales-edit-btn" : "edit-btn"}
          onClick={() => openEditForm(order)}
          disabled={actionSubmitting}
          type="button"
        >
          Edit
        </button>
      )}

      {canAdminApproveReject(order) && (
        <>
          <button
            className={mode === "ios" ? "ios-sales-approve-btn" : "approve-btn"}
            onClick={() => handleAdminApprove(order._id)}
            disabled={actionSubmitting}
            type="button"
          >
            Approve
          </button>

          <button
            className={mode === "ios" ? "ios-sales-hold-btn" : "reject-btn"}
            onClick={() => handleAdminReject(order._id)}
            disabled={actionSubmitting}
            type="button"
          >
            Hold
          </button>
        </>
      )}
       

       {canViewDiscussion(order) && (
  <button
    className={
      mode === "ios"
        ? "ios-sales-discussion-btn"
        : "sales-discussion-btn"
    }
    onClick={() => openDiscussion(order)}
    disabled={actionSubmitting}
    type="button"
    title="Open sales order discussion"
  >
    <span className="sales-discussion-btn-icon">💬</span>
    <span>Comments</span>

    {getDiscussionCount(order) > 0 && (
      <span className="sales-discussion-count">
        {getDiscussionCount(order)}
      </span>
    )}
  </button>
)}

      {canManagerApproveReject(order) && (
        <>
          <button
            className={mode === "ios" ? "ios-sales-approve-btn" : "approve-btn"}
            onClick={() => handleManagerApprove(order._id)}
            disabled={actionSubmitting}
            type="button"
          >
            Approve
          </button>

          <button
            className={mode === "ios" ? "ios-sales-hold-btn" : "reject-btn"}
            onClick={() => handleManagerReject(order._id)}
            disabled={actionSubmitting}
            type="button"
          >
            Hold
          </button>
        </>
      )}

      {canDeleteOrder(order) && (
        <button
          className={mode === "ios" ? "ios-sales-delete-btn" : "delete-btn"}
          onClick={() => handleDeleteSalesOrder(order)}
          disabled={actionSubmitting}
          type="button"
        >
          Delete
        </button>
      )}
    </>
  );
};

  return (
    <div className={`sales-order-page-root sales-premium ${canViewSalesPersonFilter ? "admin-view" : "user-view"}`}>
      <div className="sales-order-pwa-shell">
        <div className="ios-sales-page">
          <div className="ios-sales-header ios-sales-header-compact">
  <div className="ios-sales-header-row">
    <button
      type="button"
      className="ios-sales-back"
      onClick={goDashboardModules}
      aria-label="Back to dashboard"
    >
      <ArrowLeft size={19} strokeWidth={1.8} />
    </button>

    <div className="ios-sales-header-copy">
      <span>
        BHARAT RMS
      </span>

      <h2>
        Sales Orders
      </h2>
    </div>

    <div className="ios-sales-header-actions">
      {renderGradeFilter()}
      <MobilePageSearch moduleKey="sales-order" value={filters.companyName || ""} onChange={companyName => setFilters(previous => ({ ...previous, companyName, page: 1 }))} suggestions={salesOrders.map(order => order.companyName)} label="Search sales orders" placeholder="Search company name..." />

      <button
        type="button"
        className={`ios-sales-refresh ${
          iosRefreshing
            ? "spinning"
            : ""
        }`}
        onClick={iosRefreshAll}
        disabled={iosRefreshing}
        aria-label="Refresh sales orders"
      >
        <RefreshCw size={18} strokeWidth={1.8} />
      </button>
    </div>
  </div>


</div>

         <div className="ios-sales-content">
  {/* ============================================
      PWA SALES INSIGHTS
  ============================================ */}

  <div className="ios-sales-insight-grid">
    <button
      type="button"
      className={`ios-sales-insight-card today-orders ${isInsightSelected("today-orders") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("today-orders")}
      onClick={() => filterTodayOrders("today-orders")}
    >
      <span>
        Today Orders
      </span>

      <strong>
        {salesSummary.todayApproved
          .totalApprovedOrders || 0}
      </strong>

      <small>
        Approved today
      </small>
    </button>

    <button
      type="button"
      className={`ios-sales-insight-card today-revenue ${isInsightSelected("today-revenue") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("today-revenue")}
      onClick={() => filterTodayOrders("today-revenue")}
    >
      <span>
        Today Revenue
      </span>

      <strong>
        {formatSummaryCurrency(
          salesSummary.todayApproved
            .totalApprovedValue
        )}
      </strong>

      <small>
        Approved value
      </small>
    </button>

    <button
      type="button"
      className={`ios-sales-insight-card month-orders ${isInsightSelected("month-orders") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("month-orders")}
      onClick={() => filterCurrentMonthOrders("month-orders")}
    >
      <span>
        Monthly Orders
      </span>

      <strong>
        {salesSummary.monthApproved
          .totalApprovedOrders || 0}
      </strong>

      <small>
        Current period
      </small>
    </button>

    <button
      type="button"
      className={`ios-sales-insight-card month-revenue ${isInsightSelected("month-revenue") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("month-revenue")}
      onClick={() => filterCurrentMonthOrders("month-revenue")}
    >
      <span>
        Monthly Revenue
      </span>

      <strong>
        {formatSummaryCurrency(
          salesSummary.monthApproved
            .totalApprovedValue
        )}
      </strong>

      <small>
        Current period
      </small>
    </button>
  </div>

  <button
    type="button"
    className="ios-sales-new-btn ios-sales-new-btn-content"
    onClick={openNewForm}
  >
    <Plus size={18} strokeWidth={2} aria-hidden="true" /> New Sales Order
  </button>

  <div className="ios-sales-tab-card">
              <button
                type="button"
                className={activeTab === "approved" ? "active" : ""}
                onClick={() => {
  setActiveTab("approved");

  setFilters((prev) => ({
    ...prev,
    page: 1,
    approvalTab: "approved",
  }));
}}
              >
                Approved
              </button>

              <button
                type="button"
                className={activeTab === "pending_rejected" ? "active" : ""}
                onClick={() => {
  setActiveTab("pending_rejected");

  setFilters((prev) => ({
    ...prev,
    page: 1,
    approvalTab: "pending_rejected",
  }));
}}
              >
                Pending / Hold
              </button>
            </div>

            <div className="ios-sales-toolbar">
  <button
    type="button"
    className="ios-sales-filter-open"
    onClick={() =>
      setShowIosFilters(true)
    }
  >
    <SlidersHorizontal size={15} strokeWidth={1.8} aria-hidden="true" />
    More Filters
  </button>

  {filters.companyName && (
    <div className="ios-sales-active-search">
      <span>
        Company
      </span>

      <strong>
        {filters.companyName}
      </strong>

      <button
        type="button"
        onClick={() =>
          setFilters((previous) => ({
            ...previous,
            companyName: "",
            page: 1,
          }))
        }
        aria-label="Remove company search"
      >
        ×
      </button>
    </div>
  )}
</div>

            {showIosFilters && (
              <div className="ios-sales-filter-overlay">
                <div className="ios-sales-filter-card">
                  <div className="ios-sales-filter-head">
                    <div>
                      <h3>Filters</h3>
                      <p>Filter sales order records</p>
                    </div>

                    <button type="button" onClick={() => setShowIosFilters(false)}>
                      ×
                    </button>
                  </div>

                  {canViewSalesPersonFilter && (
                    <>
                      <label className="ios-sales-filter-label">Sales Person</label>

                      <div className="ios-sales-chip-wrap">
                        <button
                          type="button"
                          className={!filters.salesPersonId ? "active" : ""}
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              salesPersonId: "",
                              page: 1,
                            }))
                          }
                        >
                          All
                        </button>

                        {salesPersons.map((person) => (
                          <button
                            type="button"
                            key={person._id}
                            className={filters.salesPersonId === person._id ? "active" : ""}
                            onClick={() =>
                              setFilters((prev) => ({
                                ...prev,
                                salesPersonId: person._id,
                                page: 1,
                              }))
                            }
                          >
                            {person.name}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  <div className="ios-sales-date-grid">
                    <div className="ios-sales-field">
                      <label>Start Date</label>
                      <input
                        type="date"
                        name="fromDate"
                        value={filters.fromDate}
                        onChange={handleFilterChange}
                        disabled={actionSubmitting}
                      />
                    </div>

                    <div className="ios-sales-field">
                      <label>End Date</label>
                      <input
                        type="date"
                        name="toDate"
                        value={filters.toDate}
                        min={filters.fromDate || ""}
                        disabled={!filters.fromDate || actionSubmitting}
                        onChange={handleFilterChange}
                      />
                    </div>
                  </div>

                  <div className="ios-sales-filter-actions">
                    <button
                      type="button"
                      onClick={() => {
                        clearFilters();
                        setShowIosFilters(false);
                      }}
                    >
                      Clear
                    </button>

                    <button type="button" onClick={() => setShowIosFilters(false)}>
                      Apply
                    </button>
                  </div>
                </div>
              </div>
            )}

            {visibleOrders.length === 0 ? (
              <div className="ios-sales-empty">
                <strong>No sales orders found</strong>
                <p>Use filters or refresh to check latest records.</p>
              </div>
            ) : (
              visibleOrders.map((order) => {
                const meta = getStatusMeta(order.approvalStatus);
                const holdComment = getHoldComment(order);

                return (
                                   <div
                    key={order._id}
                    className="ios-sales-card sales-click-row"
                    style={{ borderLeftColor: meta.border, "--sales-status-color": meta.border }}
                    onClick={() => openOrderDetail(order)}
                  >
                    <div className="ios-sales-card-top">
                      <div>
                        <h4>{order.companyName || "-"}</h4>
                        <p>PO: {order.poNumber || "-"}</p>
                      </div>

                      <div className="sales-order-datetime">
  <span className="sales-order-date">
    {formatDateTimeParts(getListDate(order)).date}
  </span>

  <span className="sales-order-time">
    {formatDateTimeParts(getListDate(order)).time}
  </span>
</div>
                    </div>

                    <div
  className="ios-sales-status-pill"
  style={{ background: meta.bg, color: meta.color }}
>
  {formatStatus(order.approvalStatus)}
</div>

{holdComment && (
  <div className="ios-sales-hold-box">
    Hold Reason: {holdComment}
  </div>
)}

{getLatestDiscussionComment(order) &&
  order.approvalStatus !== "approved" && (
    <div className="ios-sales-latest-comment">
      <span>
        💬 {getCommentUserName(getLatestDiscussionComment(order))}
      </span>

      <strong>
        {getCommentText(getLatestDiscussionComment(order))}
      </strong>
    </div>
  )}

                    <div className="ios-sales-money-card">
                      <span>Order Value</span>
                      <strong>₹{formatCurrency(order.orderValue)}</strong>
                    </div>

                    <div className="ios-sales-info-grid">
                      {canViewSalesPersonFilter && (
                        <IosInfo
                          label="Sales Person"
                          value={order.salesPersonName || order.salesPersonId?.name || "-"}
                        />
                      )}

                      <IosInfo label="Contact" value={order.contactPersonName || "-"} />
                      <IosInfo label="Mobile" value={order.contactPersonNumber || "-"} />
                      <IosInfo label="Payment" value={formatPaymentTerms(order.paymentTerms)} />
                      <IosInfo label="Address" value={order.companyAddress || "-"} full />
                    </div>

                     <div className="ios-sales-action-row" onClick={stopRowClick}>
                      {renderOrderActions(order, "ios")}
                    </div>
                  </div>
                );
              })
            )}

            <div className="ios-sales-pagination">
              <button
                type="button"
                onClick={prevPage}
                disabled={pagination.currentPage <= 1}
              >
                Prev
              </button>

              <span>
                Page {pagination.currentPage || 1} / {pagination.totalPages || 1}
              </span>

              <button
                type="button"
                onClick={nextPage}
                disabled={pagination.currentPage >= pagination.totalPages}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>

      <div
        className={`sales-order-container sales-order-desktop-page ${
          canViewSalesPersonFilter ? "admin-view" : "user-view"
        }`}
      >
        <div className="sales-order-header">
          <div>
            <h2>Sales Order Sheet</h2>
            <p>Approved, pending and hold sales orders</p>
          </div>

          <button
            type="button"
            className="new-sales-btn"
            onClick={openNewForm}
            disabled={actionSubmitting}
          >
            + New Sales Order
          </button>
        </div>

        <div className="sales-status-tabs">
  <button
    className={activeTab === "approved" ? "active-tab" : ""}
    onClick={() => {
      setActiveTab("approved");
      setFilters((prev) => ({
        ...prev,
        page: 1,
        approvalTab: "approved",
      }));
    }}
    disabled={actionSubmitting}
    type="button"
  >
    Approved
  </button>

  <button
    className={activeTab === "pending_rejected" ? "active-tab" : ""}
    onClick={() => {
      setActiveTab("pending_rejected");
      setFilters((prev) => ({
        ...prev,
        page: 1,
        approvalTab: "pending_rejected",
      }));
    }}
    disabled={actionSubmitting}
    type="button"
  >
    Pending / Hold
  </button>
</div>
          <div className="sales-insight-strip">
    <button
    type="button"
    className={`sales-insight-card today-order sales-click-card ${isInsightSelected("today-orders") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("today-orders")}
    onClick={() => filterTodayOrders("today-orders")}
  >
    <span>Today Orders</span>
    <strong>
      {salesSummary.todayApproved.totalApprovedOrders || 0}
    </strong>
    </button>

  <button
  type="button"
  className={`sales-insight-card today-revenue sales-click-card ${isInsightSelected("today-revenue") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("today-revenue")}
  onClick={() => filterTodayOrders("today-revenue")}
>
  <span>Today Revenue</span>
  <strong>
    {formatSummaryCurrency(
      salesSummary.todayApproved.totalApprovedValue
    )}
  </strong>
</button>

 <button
  type="button"
  className={`sales-insight-card month-order sales-click-card ${isInsightSelected("month-orders") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("month-orders")}
  onClick={() => filterCurrentMonthOrders("month-orders")}
>
  <span>
    Monthly Orders
  </span>

  <strong>
    {salesSummary.monthApproved.totalApprovedOrders || 0}
  </strong>
</button>

  <button
  type="button"
  className={`sales-insight-card month-revenue sales-click-card ${isInsightSelected("month-revenue") ? "insight-selected" : ""}`}
      aria-pressed={isInsightSelected("month-revenue")}
  onClick={() => filterCurrentMonthOrders("month-revenue")}
>
  <span>
    Monthly Revenue
  </span>

  <strong>
    {formatSummaryCurrency(
      salesSummary.monthApproved.totalApprovedValue
    )}
  </strong>
</button>
</div>
        <div className="sales-filter-card">
                    <div className="sales-filter-grid">
            <div className="filter-field">
              <label>Company</label>
              <input
                type="text"
                name="companyName"
                value={filters.companyName || ""}
                onChange={handleFilterChange}
                placeholder="Search company..."
                disabled={actionSubmitting}
              />
            </div>

            <div className="filter-field"><label>Grade</label>{renderGradeFilter()}</div>

            {canViewSalesPersonFilter && (
              <div className="filter-field">
                <label>Sales Person</label>
                <select
                  name="salesPersonId"
                  value={filters.salesPersonId}
                  onChange={handleFilterChange}
                  disabled={actionSubmitting}
                >
                  <option value="">All Sales Persons</option>
                  {salesPersons.map((person) => (
                    <option key={person._id} value={person._id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="filter-field">
              <label>Start Date</label>
              <input
                type="date"
                name="fromDate"
                value={filters.fromDate}
                onChange={handleFilterChange}
                disabled={actionSubmitting}
              />
            </div>

            <div className="filter-field">
              <label>End Date</label>
              <input
                type="date"
                name="toDate"
                value={filters.toDate}
                min={filters.fromDate || ""}
                disabled={!filters.fromDate || actionSubmitting}
                onChange={handleFilterChange}
              />
            </div>

            <div className="filter-buttons">
              <button
                className="clear-btn"
                onClick={clearFilters}
                disabled={actionSubmitting}
                type="button"
              >
                Clear
              </button>
            </div>
          </div>
        </div>

          <div className="sales-table-wrapper browser-scroll-table">
          <table className="sales-order-table">
            <thead>
              <tr>
                <th className="sticky-col sticky-head col-date">{activeTab === "approved" ? "Approval Date" : "Date"}</th>

                {canViewSalesPersonFilter && (
                  <th className="sticky-col sticky-head col-sales">
                    Sales Person
                  </th>
                )}

                <th className="sticky-col sticky-head col-company">Company</th>
                <th>PO No</th>
                <th>Contact</th>
                <th>Value</th>
                <th>Payment</th>
                <th>Status</th>
                <th>PDF</th>
                <th>Action</th>
              </tr>
            </thead>

            <tbody>
              {visibleOrders.length === 0 ? (
                <tr>
                  <td
                    colSpan={canViewSalesPersonFilter ? 10 : 9}
                    className="no-data"
                  >
                    No sales orders found
                  </td>
                </tr>
              ) : (
                visibleOrders.map((order) => {
                  const pdfUrl = getPdfUrl(order);

                  return (
                                        <tr
                      key={order._id}
                      className="sales-click-row"
                      onClick={() => openOrderDetail(order)}
                    >
                     <td className="sticky-col col-date">
  <div className="sales-order-datetime">
    <span className="sales-order-date">
      {formatDateTimeParts(getListDate(order)).date}
    </span>

    <span className="sales-order-time">
      {formatDateTimeParts(getListDate(order)).time}
    </span>
  </div>
</td>

                      {canViewSalesPersonFilter && (
                        <td className="sticky-col col-sales">
                          {order.salesPersonName ||
                            order.salesPersonId?.name ||
                            "-"}
                        </td>
                      )}

                      <td className="sticky-col col-company">
                        <b>{order.companyName || "-"}</b>
                        <br />
                        <small>{order.companyAddress || "-"}</small>
                      </td>

                      <td>{order.poNumber || "-"}</td>

                      <td>
                        {order.contactPersonName || "-"}
                        <br />
                        <small>{order.contactPersonNumber || "-"}</small>
                      </td>

                      <td>Rs. {formatCurrency(order.orderValue)}</td>

                      <td>{formatPaymentTerms(order.paymentTerms)}</td>

                      <td>{renderStatusBlock(order)}</td>

                                            <td onClick={stopRowClick}>
                        {pdfUrl ? (
                          <a
                            className="pdf-btn"
                            href={pdfUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            PDF
                          </a>
                        ) : (
                          "-"
                        )}
                      </td>

                                            <td
  className="sales-order-action-cell"
  onClick={stopRowClick}
>
  {renderOrderActions(order)}

  {!canEditOrder(order) &&
  !canAdminApproveReject(order) &&
  !canManagerApproveReject(order) &&
  !canViewDiscussion(order) &&
  !canDeleteOrder(order) &&
  "-"}
</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="sales-pagination">
          <button onClick={prevPage} disabled={pagination.currentPage <= 1} type="button">
            Prev
          </button>

          <div className="page-numbers">
            {getPageNumbers().map((page, index) =>
              page === "..." ? (
                <span key={index} className="dots">
                  ...
                </span>
              ) : (
                <button
                  key={page}
                  className={pagination.currentPage === page ? "active-page" : ""}
                  onClick={() => goToPage(page)}
                  disabled={actionSubmitting}
                  type="button"
                >
                  {page}
                </button>
              )
            )}
          </div>

          <button
            onClick={nextPage}
            disabled={pagination.currentPage >= pagination.totalPages}
            type="button"
          >
            Next
          </button>

          <span className="total-records">Total: {pagination.totalRecords}</span>
        </div>
      </div>

      {showForm && (
        <SalesOrderForm
          onClose={closeForm}
          refresh={fetchSalesOrders}
          editOrder={editOrder}
        />
      )}

                  {selectedOrderDetail && (
        <SalesOrderDetailModal
          order={selectedOrderDetail}
          onClose={closeOrderDetail}
          formatCurrency={formatCurrency}
          formatPaymentTerms={formatPaymentTerms}
          formatStatus={formatStatus}
          formatDateTimeParts={formatDateTimeParts}
          getPdfUrl={getPdfUrl}
        />
      )}

      {approvalModal.open && (
        <div className="approval-modal-overlay">
          <div className="approval-modal-card">
            <div
              className={`approval-icon ${
                isApproveAction ? "approval-icon-approve" : "approval-icon-reject"
              }`}
            >
              {isApproveAction ? "✓" : "!"}
            </div>

            <h3>
  {isDeleteAction
    ? "Delete Sales Order"
    : isApproveAction
    ? "Approve Sales Order"
    : "Hold Sales Order"}
</h3>

            <p>
  {isDeleteAction
    ? "Are you sure you want to permanently delete this sales order?"
    : isApproveAction
    ? "Are you sure you want to approve this sales order?"
    : "Please enter hold reason below."}
</p>

            {isRejectAction && !isDeleteAction && (
              <textarea
                value={rejectionComment}
                onChange={(e) => setRejectionComment(e.target.value)}
                placeholder="Enter hold reason"
                disabled={actionSubmitting}
              />
            )}

            <div className="approval-modal-actions">
              <button
                className="modal-cancel-btn"
                onClick={closeApprovalModal}
                disabled={actionSubmitting}
                type="button"
              >
                Cancel
              </button>

              <button
  className={
    isDeleteAction
      ? "modal-delete-btn"
      : isApproveAction
      ? "modal-approve-btn"
      : "modal-reject-btn"
  }
                onClick={submitApprovalAction}
                disabled={actionSubmitting}
                type="button"
              >
                {getActionButtonText()}
              </button>
            </div>

                        {actionSubmitting && (
              <div className="approval-progress-note">
                Please wait, processing request and sending email...
              </div>
            )}
          </div>
        </div>
      )}

      {discussionModal.open && discussionModal.order && (
  <div
    className="sales-discussion-overlay"
    onMouseDown={(e) => {
      if (e.target === e.currentTarget && !discussionSending) {
        closeDiscussion();
      }
    }}
  >
    <div
      className="sales-discussion-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Sales order discussion"
    >
      <div className="sales-discussion-header">
        <div className="sales-discussion-header-icon">💬</div>

        <div className="sales-discussion-header-copy">
          <span>SALES ORDER DISCUSSION</span>
          <h3>{discussionModal.order.companyName || "-"}</h3>
          <p>
            PO: {discussionModal.order.poNumber || "-"}
            {" · "}
            {formatStatus(discussionModal.order.approvalStatus)}
          </p>
        </div>

        <button
          type="button"
          className="sales-discussion-close"
          onClick={closeDiscussion}
          disabled={discussionSending}
          aria-label="Close discussion"
        >
          ×
        </button>
      </div>

      <div className="sales-discussion-context">
        <div>
          <span>Conversation</span>
          <strong>Admin / MD Sir ↔ Sales Person</strong>
        </div>

        <div
          className={`sales-discussion-status ${
            discussionModal.order.approvalStatus === "approved"
              ? "approved"
              : "active"
          }`}
        >
          {discussionModal.order.approvalStatus === "approved"
            ? "Read Only"
            : "Active"}
        </div>
      </div>

      {getHoldComment(discussionModal.order) && (
        <div className="sales-discussion-hold-reason">
          <span>Current Hold Reason</span>
          <strong>{getHoldComment(discussionModal.order)}</strong>
        </div>
      )}

      <div className="sales-discussion-messages">
        {discussionLoading ? (
          <div className="sales-discussion-state">
            <div className="sales-discussion-loader" />
            <strong>Loading discussion...</strong>
            <span>Getting the latest comments</span>
          </div>
        ) : discussionError && discussionComments.length === 0 ? (
          <div className="sales-discussion-state error">
            <strong>Unable to load discussion</strong>
            <span>{discussionError}</span>

            <button
              type="button"
              onClick={() => openDiscussion(discussionModal.order)}
            >
              Try Again
            </button>
          </div>
        ) : discussionComments.length === 0 ? (
          <div className="sales-discussion-empty">
            <div>💬</div>
            <strong>No comments yet</strong>
            <span>Start the discussion for this sales order.</span>
          </div>
        ) : (
          discussionComments.map((comment, index) => {
            const own = isOwnComment(comment);

            return (
              <div
                key={
                  comment?._id ||
                  `${getCommentDate(comment)}-${index}`
                }
                className={`sales-discussion-message-row ${
                  own ? "own" : "other"
                }`}
              >
                <div className="sales-discussion-message-meta">
  <strong>{getCommentUserName(comment)}</strong>

  {getCommentRole(comment) && (
    <span className="sales-discussion-role">
      {getCommentRole(comment)}
    </span>
  )}
</div>

                <div className="sales-discussion-bubble">
                  {getCommentText(comment)}
                </div>

                <div className="sales-discussion-time">
                  {formatCommentDate(getCommentDate(comment))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {discussionError && discussionComments.length > 0 && (
        <div className="sales-discussion-inline-error">
          {discussionError}
        </div>
      )}

      {canWriteDiscussion(discussionModal.order) ? (
        <div className="sales-discussion-composer">
          <div className="sales-discussion-compose-label">
            <strong>Add Comment</strong>
            <span>{discussionComment.length}/1000</span>
          </div>

          <textarea
            value={discussionComment}
            onChange={(e) =>
              setDiscussionComment(e.target.value.slice(0, 1000))
            }
            placeholder="Write a comment or reply..."
            disabled={discussionSending}
            rows={3}
          />

          <div className="sales-discussion-compose-bottom">
            <span>
              Your comment will be visible to the sales order team.
            </span>

            <button
              type="button"
              className="sales-discussion-send"
              onClick={submitDiscussionComment}
              disabled={
                discussionSending || !discussionComment.trim()
              }
            >
              {discussionSending ? "Sending..." : "Send Comment"}
            </button>
          </div>
        </div>
      ) : (
        <div className="sales-discussion-readonly">
          <span>✓</span>

          <div>
            <strong>Discussion closed</strong>
            <p>
              This sales order is finally approved. Previous comments
              remain available for reference.
            </p>
          </div>
        </div>
      )}
    </div>
  </div>
)}

    </div>
  );
};

function SalesOrderDetailModal({
  order,
  onClose,
  formatCurrency,
  formatPaymentTerms,
  formatStatus,
  formatDateTimeParts,
  getPdfUrl,
}) {
  const pdfUrl = getPdfUrl(order);
  const dateParts = formatDateTimeParts(order.orderDate || order.createdAt);

  const approvedDate =
    order.managerApproval?.approvedAt ||
    order.adminApproval?.approvedAt ||
    order.checkedAt ||
    "";

  const approvalDate = approvedDate
    ? (() => {
        const parts = formatDateTimeParts(approvedDate);
        return `${parts.date} ${parts.time}`;
      })()
    : "-";

  const rows = [
  ["Company", order.companyName],
  ["Address", order.companyAddress],
  ["GSTIN", order.gstinNumber],
  ["Enquiry Number", order.enquiryNumber],
  ["PO Number", order.poNumber],
    ["Checklist No", order.checklistNumber],
    ["Order Type", order.orderType],
    ["Supply / Finish", order.supplyFinish],
    ["Customer Type", order.customerType],
    ["Contact Person", order.contactPersonName],
    ["Contact Number", order.contactPersonNumber],
    ["Sales Person", order.salesPersonName || order.salesPersonId?.name],
    ["Sales Email", order.salesPersonEmail],
    ["Payment Terms", formatPaymentTerms(order.paymentTerms)],
    ["Approval Status", formatStatus(order.approvalStatus)],
    ["Final Approval Date", approvalDate],
    ["Order Value", `₹${formatCurrency(order.orderValue)}`],
    ["Material / Size / Qty", order.sizeGradeQuantityRate || "-"],
    ["Created Date", `${dateParts.date} ${dateParts.time}`],
  ];

  return (
    <div className="sales-detail-overlay" onClick={onClose}>
      <div className="sales-detail-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sales-detail-head">
          <div>
            <span>Sales Order Detail</span>
            <h3>{order.companyName || "-"}</h3>
            <p>
  PO: {order.poNumber || "-"} · Enquiry: {order.enquiryNumber || "-"}
</p>
          </div>

          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="sales-detail-value-card">
          <span>Order Value</span>
          <strong>₹{formatCurrency(order.orderValue)}</strong>
        </div>

        <div className="sales-detail-grid">
          {rows.map(([label, value]) => (
            <div
              key={label}
              className={`sales-detail-item ${
                label === "Material / Size / Qty"
                  ? "sales-detail-item-wide"
                  : ""
              }`}
            >
              <span>{label}</span>
              <strong>{value || "-"}</strong>
            </div>
          ))}
        </div>

        {pdfUrl && (
          <div className="sales-detail-actions">
            <a href={pdfUrl} target="_blank" rel="noreferrer">
              Open PDF
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

// function IosStat({ label, value }) {
//   return (
//     <div className="ios-sales-stat-box">
//       <strong>{value}</strong>
//       <span>{label}</span>
//     </div>
//   );
// }

function IosInfo({ label, value, full }) {
  return (
    <div className={`ios-sales-info-box ${full ? "full" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export { SalesOrderDetailModal };
export default SalesOrderList;
