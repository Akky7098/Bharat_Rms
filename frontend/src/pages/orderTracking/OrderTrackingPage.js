import { getProductConfig } from "../../services/enquiryForm";
import { getSteelFilterOptions, mergeSteelCatalog } from "./steelGradeFilters";
import OrderTrackingMultiFilter from "./components/OrderTrackingMultiFilter";
import OrderTrackingStatusFilter from "./components/OrderTrackingStatusFilter";
import ModuleDownload, { useModuleReport } from "../../components/ModuleDownload";
import { fetchAllReportRows } from "../../services/reportExportService";
import { formatDate, formatOrderDate, formatMaterial, getOrderHealth } from "./orderTrackingUtils";
import MobilePageSearch from "../../components/MobilePageSearch";
import React, {
  useCallback,
  useEffect,
  useState,
} from "react";

import {
  AlertCircle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  PackageSearch,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from "lucide-react";

import {
  getOrderTrackingById,
  getOrderTrackingList,
  syncApprovedSalesOrders,
} from "../../services/orderTrackingService";

import OrderTrackingTable from "./components/OrderTrackingTable";
import OrderTrackingDetail from "./components/OrderTrackingDetail";

import "./OrderTrackingPage.css";

const PAGE_SIZE = 25;

/* =========================================================
   URL HELPERS
========================================================= */

const getTrackingIdFromUrl = () => {
  const params =
    new URLSearchParams(
      window.location.search
    );

  return (
    params.get("tracking") ||
    ""
  );
};

const setTrackingIdInUrl = (
  trackingId
) => {
  const url =
    new URL(
      window.location.href
    );

  if (trackingId) {
    url.searchParams.set(
      "tracking",
      trackingId
    );
  } else {
    url.searchParams.delete(
      "tracking"
    );
  }

  window.history.pushState(
    { ...window.history.state, rmsTrackingDetail: true },
    "",
    url
  );
};

/* =========================================================
   NORMALIZE LIST RESPONSE

   IMPORTANT:
   Backend is responsible for global sorting:

   approvedAt DESC
   createdAt DESC
   _id DESC

   Do NOT sort the returned page again in frontend.
========================================================= */

const normalizeListResponse = (
  response
) => {
  const payload =
    response?.data || {};

  return {
    items:
      Array.isArray(
        payload.items
      )
        ? payload.items
        : [],

    pagination:
      payload.pagination || {
        page: 1,
        limit: PAGE_SIZE,
        total: 0,
        totalPages: 1,
      },
  };
};

/* =========================================================
   NORMALIZE DETAIL RESPONSE
========================================================= */

const normalizeDetailResponse = (
  response
) =>
  response?.data || null;

/* =========================================================
   SCROLL ORDER TRACKING TO TOP
========================================================= */

const scrollOrderTrackingToTop =
  () => {
    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });

    const main =
      document.querySelector(
        ".dashboard .main"
      );

    if (
      main &&
      typeof main.scrollTo ===
        "function"
    ) {
      main.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    }
  };

/* =========================================================
   COMPONENT

   Main Order Tracking Back:
   -> Dashboard Home

   Detail Back:
   -> Order Tracking List
========================================================= */

const OrderTrackingPage = ({
  onBack,
}) => {
  /* =======================================================
     DETAIL STATE
  ======================================================= */

  const [
    selectedTrackingId,
    setSelectedTrackingId,
  ] = useState(
    getTrackingIdFromUrl()
  );

  const [
    selectedTracking,
    setSelectedTracking,
  ] = useState(null);

  /* =======================================================
     LIST STATE
  ======================================================= */

  const [
    trackings,
    setTrackings,
  ] = useState([]);

  /*
   * IMPORTANT:
   *
   * page is REQUEST state.
   *
   * pagination contains RESPONSE metadata.
   *
   * Keeping these separate prevents the page from
   * resetting itself after a successful API response.
   */
  const [
    page,
    setPage,
  ] = useState(1);

  const [
    pagination,
    setPagination,
  ] = useState({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });

  /* =======================================================
     FILTERS
  ======================================================= */

  const [
    search,
    setSearch,
  ] = useState("");

  const [
    status,
    setStatus,
  ] = useState("");

  const [
    orderType,
    setOrderType,
  ] = useState("");

  const [
    processType,
    setProcessType,
  ] = useState("");

  const [mill, setMill] = useState("");
  const [mills, setMills] = useState([]);
  const [steelCategory, setSteelCategory] = useState("");
  const [steelCatalog, setSteelCatalog] = useState(() => mergeSteelCatalog());
  const [grade, setGrade] = useState("");
  const [discoveredGrades, setDiscoveredGrades] = useState([]);
  const { categories: steelCategories, grades } = getSteelFilterOptions(steelCatalog, steelCategory, discoveredGrades);

  useEffect(() => {
    let active = true;
    getProductConfig().then(config => {
      if (active) setSteelCatalog(previous => mergeSteelCatalog(Object.fromEntries(
        Object.entries(mergeSteelCatalog(config)).map(([key, values]) => [key, [...new Set([...values, ...(previous[key] || [])])]])
      )));
    }).catch(() => {
      // The bundled Enquiry catalogue remains available if the request fails.
    });
    return () => { active = false; };
  }, []);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [syncMessage, setSyncMessage] = useState("");

  useModuleReport(async () => {
    const filters = { search: search.trim(), status, orderType, processType, mill, grade, steelCategory, fromDate, toDate };
    const rows = await fetchAllReportRows(getOrderTrackingList, filters);
    const healthCounts = rows.reduce((counts, row) => {
      const label = getOrderHealth(row).label;
      counts[label] = (counts[label] || 0) + 1;
      return counts;
    }, {});
    return {
      title: "Order Tracking",
      filters: Object.entries(filters).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`).join(" · ") || "All orders",
      summary: Object.entries(healthCounts),
      columns: ["Customer", "Order / Approval date", "Tracking no.", "PO", "SO", "Mill", "Sales person", "Material", "Current stage", "Est. ready", "Est. delivery", "Health"],
      rows: rows.map(row => [row.companyName || "", formatOrderDate(row), row.trackingNumber || "", row.poNumber || "", row.salesOrderNo || "", row.millName || "", row.salesPersonName || "", formatMaterial(row.material), row.currentStatusLabel || row.currentStatus, formatDate(row.estimatedReadyDate), formatDate(row.estimatedDeliveryDate), getOrderHealth(row).label]),
    };
  });

  /* =======================================================
     LOADING / ERROR
  ======================================================= */

  const [
    loadingList,
    setLoadingList,
  ] = useState(true);

  const [
    loadingDetail,
    setLoadingDetail,
  ] = useState(false);

  const [
    refreshing,
    setRefreshing,
  ] = useState(false);

  const [
    error,
    setError,
  ] = useState("");

  const isDetailView =
    Boolean(
      selectedTrackingId
    );

  /* =======================================================
     FETCH LIST

     requestPage is explicitly supplied.

     This function does NOT depend on pagination.page.
     That prevents the pagination response from causing
     another request for Page 1.
  ======================================================= */

  const fetchList =
    useCallback(
      async ({
        requestPage = 1,
        silent = false,
      } = {}) => {
        try {
          if (!silent) {
            setLoadingList(
              true
            );
          }

          setError("");

          const finalPage =
            Math.max(
              Number(
                requestPage
              ) || 1,
              1
            );

          const response =
            await getOrderTrackingList({
              mill, grade, steelCategory, fromDate, toDate,
              page:
                finalPage,

              limit:
                PAGE_SIZE,

              search:
                search.trim() ||
                undefined,

              status:
                status ||
                undefined,

              orderType:
                orderType ||
                undefined,

              processType:
                processType ||
                undefined,
            });

          const normalized =
            normalizeListResponse(
              response
            );

          setTrackings(
            normalized.items
          );
          setMills(response?.data?.mills || []);
          setDiscoveredGrades(response?.data?.grades || []);
          if (response?.data?.gradeCatalog) {
            setSteelCatalog(previous => mergeSteelCatalog({ ...previous, ...response.data.gradeCatalog }));
          }

          setPagination(
            normalized.pagination
          );
        } catch (err) {
          if (grade || steelCategory) {
            setTrackings([]);
            setPagination({ page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 });
          }
          setError(
            err?.response
              ?.data
              ?.message ||
            err?.message ||
            "Failed to load order tracking"
          );
        } finally {
          setLoadingList(
            false
          );
        }
      },
      [
        search,
        status,
        orderType,
        processType, mill, grade, steelCategory, fromDate, toDate,
      ]
    );

  /* =======================================================
     FETCH DETAIL
  ======================================================= */

  const fetchDetail =
    useCallback(
      async (
        trackingId,
        {
          silent = false,
        } = {}
      ) => {
        if (!trackingId) {
          return;
        }

        try {
          if (!silent) {
            setLoadingDetail(
              true
            );
          }

          setError("");

          const response =
            await getOrderTrackingById(
              trackingId
            );

          setSelectedTracking(
            normalizeDetailResponse(
              response
            )
          );
        } catch (err) {
          setError(
            err?.response
              ?.data
              ?.message ||
            err?.message ||
            "Failed to load order tracking details"
          );
        } finally {
          setLoadingDetail(
            false
          );
        }
      },
      []
    );

  /* =======================================================
     BROWSER BACK / FORWARD
  ======================================================= */

  useEffect(() => {
    const onPopState =
      () => {
        const trackingId =
          getTrackingIdFromUrl();

        setSelectedTrackingId(
          trackingId
        );

        if (!trackingId) {
          setSelectedTracking(
            null
          );
        }
      };

    window.addEventListener(
      "popstate",
      onPopState
    );

    return () => {
      window.removeEventListener(
        "popstate",
        onPopState
      );
    };
  }, []);

  /* =======================================================
     LOAD LIST / DETAIL

     IMPORTANT:
     Page is NOT hardcoded to 1 anymore.

     Search is slightly debounced.
  ======================================================= */

  useEffect(() => {
    if (
      selectedTrackingId
    ) {
      fetchDetail(
        selectedTrackingId
      );

      return undefined;
    }

    const timer =
      window.setTimeout(
        () => {
          fetchList({
            requestPage:
              page,
          });
        },
        250
      );

    return () => {
      window.clearTimeout(
        timer
      );
    };
  }, [
    selectedTrackingId,
    page,
    search,
    status,
    orderType,
    processType,
    fetchDetail,
    fetchList,
  ]);

  /* =======================================================
     SEARCH CHANGE

     A new search always starts from Page 1.
  ======================================================= */

  const handleSearchChange =
    (
      event
    ) => {
      setSearch(
        event.target.value
      );

      setPage(1);
    };

  /* =======================================================
     STATUS FILTER

     Changing filter always starts from Page 1.
  ======================================================= */

  const handleStatusChange = (value) => {
    setStatus(value);
    setPage(1);
  };

  /* =======================================================
     ORDER TYPE FILTER
  ======================================================= */

  const handleOrderTypeChange =
    (
      event
    ) => {
      setOrderType(
        event.target.value
      );

      setPage(1);
    };

  /* =======================================================
     PROCESS FILTER
  ======================================================= */

  const handleProcessTypeChange =
    (
      event
    ) => {
      setProcessType(
        event.target.value
      );

      setPage(1);
    };

  /* =======================================================
     OPEN ORDER DETAIL
  ======================================================= */

  const openTracking =
    (
      trackingId
    ) => {
      setTrackingIdInUrl(
        trackingId
      );

      setSelectedTrackingId(
        trackingId
      );

      setSelectedTracking(
        null
      );

      scrollOrderTrackingToTop();
    };

  /* =======================================================
     DETAIL BACK
     Detail -> Order Tracking List
  ======================================================= */

  const closeTracking =
    () => {
      if (window.history.state?.rmsTrackingDetail) {
        window.history.back();
        return;
      }
      const url =
        new URL(
          window.location.href
        );

      url.searchParams.delete(
        "tracking"
      );

      window.history.replaceState(
        { ...window.history.state, rmsTrackingDetail: false },
        "",
        url
      );

      setSelectedTrackingId(
        ""
      );

      setSelectedTracking(
        null
      );

      scrollOrderTrackingToTop();
    };

  /* =======================================================
     MAIN PWA BACK
     Order Tracking -> Dashboard Home
  ======================================================= */

  const handlePwaBack =
    () => {
      /*
       * If currently inside order detail,
       * return to Order Tracking list first.
       */
      if (
        selectedTrackingId
      ) {
        closeTracking();

        return;
      }

      /*
       * Primary navigation:
       * Dashboard controls module navigation.
       */
      if (
        typeof onBack ===
        "function"
      ) {
        onBack();

        return;
      }

      /*
       * Production-safe fallback.
       */
      const dashboardUrl =
        `${window.location.origin}` +
        "/dashboard#dashboard";

      window.location.replace(
        dashboardUrl
      );
    };

  /* =======================================================
     REFRESH + SYNC LIST

     Keep user on current page.
  ======================================================= */

  const refreshList =
    async () => {
      try {
        setRefreshing(
          true
        );

        setError("");

        let cursor;
        let processed = 0;
        let failed = 0;
        const failureReasons = new Set();
        do {
          const response = await syncApprovedSalesOrders(cursor);
          const batch = response.data || {};
          processed += (batch.syncedCount || 0) + (batch.alreadySyncedCount || 0) + (batch.failedCount || 0);
          failed += batch.failedCount || 0;
          (batch.failed || []).forEach(item => failureReasons.add(item.error || item.message || "Check Sales Order process details"));
          setSyncMessage(`Syncing: ${processed} orders checked…`);
          cursor = batch.nextCursor;
        } while (cursor);
        setSyncMessage(`Sync complete: ${processed} approved orders checked; ${processed - failed} synced or already linked; ${failed} could not sync.${failureReasons.size ? ` Reasons: ${[...failureReasons].join(" ")}` : ""}`);

      } catch (err) {
        setError(
          err?.response
            ?.data
            ?.message ||
          err?.message ||
          "Failed to sync order tracking"
        );
      } finally {
        await fetchList({ requestPage: page, silent: true });
        setRefreshing(
          false
        );
      }
    };

  /* =======================================================
     REFRESH DETAIL
  ======================================================= */

  const refreshDetail =
    async () => {
      if (
        !selectedTrackingId
      ) {
        return;
      }

      try {
        setRefreshing(
          true
        );

        setError("");

        await fetchDetail(
          selectedTrackingId,
          {
            silent:
              true,
          }
        );
      } catch (err) {
        setError(
          err?.response
            ?.data
            ?.message ||
          err?.message ||
          "Failed to refresh tracking details"
        );
      } finally {
        setRefreshing(
          false
        );
      }
    };

  /* =======================================================
     PAGINATION HELPERS
  ======================================================= */

  const totalPages =
    Math.max(
      Number(
        pagination
          .totalPages
      ) || 1,
      1
    );

  const canGoPrevious =
    page > 1;

  const canGoNext =
    page <
    totalPages;

  const goPreviousPage =
    () => {
      if (
        !canGoPrevious ||
        loadingList
      ) {
        return;
      }

      setPage(
        (
          currentPage
        ) =>
          Math.max(
            currentPage -
              1,
            1
          )
      );

      scrollOrderTrackingToTop();
    };

  const goNextPage =
    () => {
      if (
        !canGoNext ||
        loadingList
      ) {
        return;
      }

      setPage(
        (
          currentPage
        ) =>
          Math.min(
            currentPage +
              1,
            totalPages
          )
      );

      scrollOrderTrackingToTop();
    };

  /* =======================================================
     DETAIL VIEW
  ======================================================= */

  if (isDetailView) {
    return (
      <div className="ot-page">

        {error ? (
          <div className="ot-alert ot-alert--error">

            <AlertCircle
              size={17}
            />

            <span>
              {error}
            </span>

          </div>
        ) : null}

        <OrderTrackingDetail
          tracking={
            selectedTracking
          }

          loading={
            loadingDetail
          }

          refreshing={
            refreshing
          }

          onBack={
            closeTracking
          }

          onRefresh={
            refreshDetail
          }

          onUpdated={
            refreshDetail
          }
        />

      </div>
    );
  }

  /* =======================================================
     LIST VIEW
  ======================================================= */

  return (
    <div className="ot-page">

      {/* ===================================================
          HEADER
      =================================================== */}

      <section className="ot-page-head">

        {/* PWA BACK */}

        <button
          type="button"
          className="
            ot-pwa-header-btn
            ot-pwa-header-btn--back
          "
          onClick={
            handlePwaBack
          }
          aria-label="Back to dashboard"
          title="Back to Dashboard"
        >
          <ArrowLeft
            size={20}
          />
        </button>

        {/* TITLE */}

        <div className="ot-page-head__content">

          <span className="ot-eyebrow">
            DISPATCH CONTROL CENTER
          </span>

          <h1>
            Order Tracking
          </h1>

          <p>
            Latest approved orders first —
            with live production,
            inspection and dispatch status.
          </p>

        </div>

        {/* REFRESH */}

        <MobilePageSearch target=".ot-search input" label="Search customer, PO, SO or material" />

            <button
          type="button"
          className="
            ot-btn
            ot-btn--secondary
            ot-pwa-refresh
          "
          onClick={
            refreshList
          }
          disabled={
            refreshing
          }
          aria-label="Refresh and sync orders"
          title="Refresh & Sync"
        >
          <RefreshCw
            size={16}
            className={
              refreshing
                ? "ot-spin"
                : ""
            }
          />

          <span className="ot-refresh-text">
            Refresh & Sync
          </span>
        </button>

      </section>

      {/* ===================================================
          ERROR
      =================================================== */}

      {error ? (
        <div className="ot-alert ot-alert--error">

          <AlertCircle
            size={17}
          />

          <span>
            {error}
          </span>

        </div>
      ) : null}

      {/* ===================================================
          ORDER LIST
      =================================================== */}

      <ModuleDownload />
      {syncMessage && <div className="ot-sync-message" role="status">{syncMessage}</div>}
      <section className="ot-list-card">

        <div className="ot-list-toolbar">

          <div className="ot-list-title">

            <div className="ot-list-title__icon">
              <PackageSearch
                size={20}
              />
            </div>

            <div>

              <span className="ot-eyebrow">
                LIVE ORDERS
              </span>

              <h2>
                {pagination.total || 0}
                {" "}
                Orders
              </h2>

            </div>

          </div>

          {/* SEARCH */}

          <div className="ot-search mobile-search-original">

            <Search
              size={17}
            />

            <input
              value={
                search
              }
              onChange={
                handleSearchChange
              }
              placeholder="Search customer, PO, SO, tracking, mill, sales person…"
            />

          </div>

        </div>

        {/* =================================================
            FILTERS
        ================================================= */}

        <div className="ot-filters">
          <select aria-label="Mill" value={mill} onChange={event => { setMill(event.target.value); setPage(1); }}>
            <option value="">All mills</option>
            {mills.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <select aria-label="Steel category" value={steelCategory} onChange={event => { setSteelCategory(event.target.value); setGrade(""); setPage(1); }}>
            <option value="">All steel categories</option>
            {steelCategories.map(value => <option key={value} value={value}>{value.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase())}</option>)}
          </select>
          <OrderTrackingMultiFilter value={grade} onChange={value => { setGrade(value); setPage(1); }} options={grades.map(value => [value, value])} allLabel="All grades" singular="grade" plural="grades" label="Grades" />
          <label className="ot-date-filter">From (order / approval)<input type="date" value={fromDate} max={toDate || undefined} onChange={event => { setFromDate(event.target.value); setPage(1); }} /></label>
          <label className="ot-date-filter">To<input type="date" value={toDate} min={fromDate || undefined} onChange={event => { setToDate(event.target.value); setPage(1); }} /></label>
          <button type="button" className="ot-btn ot-btn--secondary" onClick={() => { setMill(""); setSteelCategory(""); setGrade(""); setFromDate(""); setToDate(""); setStatus(""); setOrderType(""); setProcessType(""); setSearch(""); setPage(1); }}>Clear filters</button>

          <div className="ot-filter-label">

            <SlidersHorizontal
              size={14}
            />

            Filters

          </div>

          {/* STATUS */}

          <OrderTrackingStatusFilter value={status} onChange={handleStatusChange} />

          {/* ORDER TYPE */}

          <select
            value={
              orderType
            }
            onChange={
              handleOrderTypeChange
            }
          >
            <option value="">
              H.O. + Steel Plant
            </option>

            <option value="H.O.">
              H.O.
            </option>

            <option value="N.H.O.">
              Steel Plant
            </option>

          </select>

          {/* PROCESS */}

          <select
            value={
              processType
            }
            onChange={
              handleProcessTypeChange
            }
          >
            <option value="">
              All Processes
            </option>

            <option value="AS_ROLLED">
              As Rolled
            </option>

            <option value="AS_FORGED">
              As Forged
            </option>

            <option value="AS_ROLLED_ANNEALED_NORMALIZED">
              Rolled + A/N
            </option>

            <option value="AS_FORGED_ANNEALED_NORMALIZED">
              Forged + A/N
            </option>

            <option value="AS_ROLLED_QT">
              Rolled + Q&T
            </option>

            <option value="AS_FORGED_QT">
              Forged + Q&T
            </option>

            <option value="NHO_PENDING">N.H.O. — route pending</option>
            <option value="H_O">
              H.O.
            </option>

          </select>

        </div>

        {/* =================================================
            TABLE / MOBILE CARDS
        ================================================= */}

        <OrderTrackingTable
          items={
            trackings
          }

          loading={
            loadingList
          }

          onOpen={
            openTracking
          }
        />

        {/* =================================================
            PAGINATION
        ================================================= */}

        <div className="ot-pagination">

          <span>
            Page{" "}

            <strong>
              {page}
            </strong>

            {" "}
            of
            {" "}

            <strong>
              {totalPages}
            </strong>
          </span>

          <div>

            {/* PREVIOUS */}

            <button
              type="button"
              disabled={
                !canGoPrevious ||
                loadingList
              }
              onClick={
                goPreviousPage
              }
            >
              <ChevronLeft
                size={15}
              />

              Previous
            </button>

            {/* NEXT */}

            <button
              type="button"
              disabled={
                !canGoNext ||
                loadingList
              }
              onClick={
                goNextPage
              }
            >
              Next

              <ChevronRight
                size={15}
              />
            </button>

          </div>

        </div>

      </section>

    </div>
  );
};

export default OrderTrackingPage;