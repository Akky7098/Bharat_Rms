import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  Mail,
  MessageSquare,
  RefreshCw,
  AlertCircle,
  ShieldCheck,
  LockKeyhole,
} from "lucide-react";

import {
  getBharatConnectHealth,
  getBharatConnectErrorMessage,
  isLocalBharatConnect,
} from "../../services/bharatConnectService";

import BharatConnectCustomers from "./BharatConnectCustomers";
import BharatConnectCompose from "./BharatConnectCompose";
import BharatConnectAccounts from "./BharatConnectAccounts";
import BharatConnectOAuth from "./BharatConnectOAuth";

/* =========================================================
   FUTURE MODULES

   Preserved for future development.
   Do not delete these components.
========================================================= */

/*
import BharatConnectDashboard from "./BharatConnectDashboard";
import BharatConnectMailbox from "./BharatConnectMailbox";
import BharatConnectFollowUps from "./BharatConnectFollowUps";
import BharatConnectMapping from "./BharatConnectMapping";
import BharatConnectReports from "./BharatConnectReports";

import {
  LayoutDashboard,
  Inbox,
  CalendarClock,
  GitMerge,
  BarChart3,
} from "lucide-react";
*/

import "./BharatConnect.css";

/* =========================================================
   CONFIGURATION
========================================================= */

// Keep email sending disabled until production validation.

const WRITE_OPERATIONS_VERIFIED = false;

// Local testing remains available.
// Production account management requires explicit configuration.

const ACCOUNT_MANAGEMENT_ENABLED =
  isLocalBharatConnect ||
  process.env
    .REACT_APP_BHARAT_CONNECT_ACCOUNT_MANAGEMENT_ENABLED ===
    "true";

const DEFAULT_TAB = "customers";

/* =========================================================
   ACTIVE MODULES
========================================================= */

const MODULE_TABS = [

  /*
  {
    key: "overview",
    label: "Overview",
    icon: LayoutDashboard,
  },
  */

  {
    key: "customers",
    label: "Conversations",
    icon: MessageSquare,
  },

  /*
  {
    key: "mailbox",
    label: "Mailbox",
    icon: Inbox,
  },

  {
    key: "followups",
    label: "Follow-ups",
    icon: CalendarClock,
  },

  {
    key: "mapping",
    label: "Customer Mapping",
    icon: GitMerge,
    adminOnly: true,
  },
  */

  {
    key: "accounts",
    label: "Gmail Accounts",
    icon: Mail,
  },

  /*
  {
    key: "reports",
    label: "Reports",
    icon: BarChart3,
    adminOnly: true,
  },
  */

];

/* =========================================================
   OAUTH CALLBACK
========================================================= */

function isOAuthCallback() {
  const query = new URLSearchParams(
    window.location.search
  );

  const hashQuery = new URLSearchParams(
    window.location.hash.split("?")[1] ?? ""
  );

  return [query, hashQuery].some(
    (params) =>
      params.has("state") &&
      (
        params.has("code") ||
        params.has("error")
      )
  );
}

function clearOAuthCallback() {
  const url = new URL(
    window.location.href
  );

  [
    "code",
    "state",
    "scope",
    "authuser",
    "prompt",
    "error",
    "error_description",
    "error_uri",
    "iss",
    "hd",
  ].forEach((key) => {
    url.searchParams.delete(key);
  });

  url.hash = "#bharat-connect";

  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${url.search}${url.hash}`
  );
}

/* =========================================================
   USER IDENTITY
========================================================= */

function getUserId(user) {
  return String(
    user?._id ??
    user?.id ??
    ""
  );
}

function getUserRole(user) {
  return String(
    user?.role || ""
  )
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/* =========================================================
   MAIN WORKSPACE

   Uses existing RMS authentication.
   No separate Bharat Connect login.
========================================================= */

function BharatConnectWorkspace({
  user,
  goDashboardHome,
}) {

  const rootRef = useRef(null);

  const healthRequestRef = useRef(0);

  const [activeTab, setActiveTab] =
    useState(
      () =>
        isOAuthCallback()
          ? "oauth"
          : DEFAULT_TAB
    );

  const [health, setHealth] =
    useState("checking");

  const [healthError, setHealthError] =
    useState("");

  const [composer, setComposer] =
    useState(null);

  /* =======================================================
     RMS USER AND PERMISSIONS
  ======================================================= */

  const userId = getUserId(user);

  const role = getUserRole(user);

  const isAdmin =
    role === "super_admin";

  const isAvailable =
    health === "available";

  const isOAuth =
    activeTab === "oauth";

  const isConversation =
    activeTab === "customers";

  const writeEnabled =
    WRITE_OPERATIONS_VERIFIED &&
    isAvailable;

  const oauthEnabled =
    ACCOUNT_MANAGEMENT_ENABLED &&
    isAvailable;

  const approvalEnabled =
    ACCOUNT_MANAGEMENT_ENABLED &&
    isAvailable &&
    isAdmin;

  const tabs = MODULE_TABS.filter(
    (tab) =>
      !tab.adminOnly ||
      isAdmin
  );

  /* =======================================================
     API HEALTH CHECK

     Existing RMS token is validated by backend middleware.
     No duplicate authentication.
  ======================================================= */

  const checkHealth = useCallback(
    async () => {

      const requestId =
        ++healthRequestRef.current;

      const isCurrentRequest = () =>
        requestId ===
        healthRequestRef.current;

      setHealth("checking");

      setHealthError("");

      if (!userId) {
        setHealth(
          "authentication-required"
        );

        setComposer(null);

        return false;
      }

      try {

        const token =
          localStorage.getItem("token");

        if (!token) {

          if (isCurrentRequest()) {
            setHealth(
              "authentication-required"
            );

            setComposer(null);
          }

          return false;
        }

        const response =
          await getBharatConnectHealth();

        if (!isCurrentRequest()) {
          return false;
        }

        if (
          response?.enabled === false ||
          response?.data?.enabled === false ||
          response?.code ===
            "BHARAT_CONNECT_DISABLED"
        ) {

          setHealth("disabled");

          setComposer(null);

          return false;
        }

        if (
          response?.success !== true ||
          response?.data?.status !== "available"
        ) {
          setHealth("unavailable");

          setHealthError(
            response?.message ||
            "Could not verify Bharat Connect."
          );

          setComposer(null);

          return false;
        }

        setHealth("available");

        return true;

      } catch (error) {

        if (!isCurrentRequest()) {
          return false;
        }

        const status =
          error?.response?.status;

        const code =
          error?.response?.data?.code;

        setComposer(null);

        if (
          code ===
          "BHARAT_CONNECT_DISABLED"
        ) {
          setHealth("disabled");

          return false;
        }

        if (status === 401) {

          setHealth(
            "authentication-required"
          );

          return false;
        }

        if (status === 403) {

          setHealth("forbidden");

          return false;
        }

        setHealth("unavailable");

        setHealthError(
          getBharatConnectErrorMessage(
            error
          )
        );

        return false;
      }
    },
    [userId]
  );

  useEffect(() => {

    checkHealth();

    return () => {

      // Ignore responses from an old or unmounted session.

      healthRequestRef.current += 1;
    };

  }, [checkHealth]);

  /* =======================================================
     ADAPTIVE CONVERSATION HEIGHT

     Uses the available browser space without changing
     the existing RMS sidebar or dashboard header.
  ======================================================= */

  useLayoutEffect(() => {

    if (
      !isConversation ||
      !isAvailable
    ) {
      return undefined;
    }

    const element = rootRef.current;

    if (!element) {
      return undefined;
    }

    const updateHeight = () => {

      const top = Math.max(
        0,
        element.getBoundingClientRect().top
      );

      const availableHeight =
        Math.max(
          420,
          window.innerHeight -
            top -
            12
        );

      element.style.setProperty(
        "--bc-shell-height",
        `${availableHeight}px`
      );
    };

    updateHeight();

    window.addEventListener(
      "resize",
      updateHeight
    );

    return () => {

      window.removeEventListener(
        "resize",
        updateHeight
      );

      element.style.removeProperty(
        "--bc-shell-height"
      );
    };

  }, [
    isConversation,
    isAvailable,
  ]);

  /* =======================================================
     NAVIGATION
  ======================================================= */

  const openTab = (key) => {

    if (
      !isAvailable ||
      isOAuth ||
      Boolean(composer)
    ) {
      return;
    }

    if (
      tabs.some(
        (tab) => tab.key === key
      )
    ) {
      setActiveTab(key);
    }
  };

  /* =======================================================
     EMAIL COMPOSITION
  ======================================================= */

  const openComposer = (
    initial = {}
  ) => {

    if (
      !isAvailable ||
      isOAuth
    ) {
      return;
    }

    setComposer(initial);
  };

  /* =======================================================
     GMAIL AUTHORIZATION CALLBACK
  ======================================================= */

  const handleOAuthComplete = () => {

    clearOAuthCallback();

    setActiveTab("accounts");
  };

  /* =======================================================
     MODULE CONTENT
  ======================================================= */

  const renderContent = () => {

    if (isOAuth) {

      return (
        <BharatConnectOAuth
          writeEnabled={oauthEnabled}
          onComplete={
            handleOAuthComplete
          }
        />
      );
    }

    switch (activeTab) {

      case "accounts":

        return (
          <BharatConnectAccounts
            user={user}
            writeEnabled={writeEnabled}
            oauthEnabled={oauthEnabled}
            approvalEnabled={
              approvalEnabled
            }
          />
        );

      /* ===================================================
         FUTURE MODULES

         Temporarily disabled, not deleted.
      =================================================== */

      /*
      case "mailbox":

        return (
          <BharatConnectMailbox
            user={user}
            onCompose={openComposer}
            writeEnabled={writeEnabled}
          />
        );

      case "followups":

        return (
          <BharatConnectFollowUps
            writeEnabled={writeEnabled}
          />
        );

      case "mapping":

        return isAdmin ? (
          <BharatConnectMapping
            user={user}
            writeEnabled={writeEnabled}
          />
        ) : null;

      case "reports":

        return isAdmin ? (
          <BharatConnectReports
            user={user}
          />
        ) : null;

      case "overview":

        return (
          <BharatConnectDashboard
            openTab={openTab}
          />
        );
      */

      default:

        return (
          <BharatConnectCustomers
            user={user}
            onCompose={openComposer}
            writeEnabled={writeEnabled}
          />
        );
    }
  };

  /* =======================================================
     CONNECTION STATES

     Only visible when something needs attention.
  ======================================================= */

  const renderSystemState = () => {

    if (health === "checking") {

      return (
        <div
          className="bc-simple-state"
          role="status"
        >

          <RefreshCw
            size={25}
            className="bc-spin"
          />

          <p>Connecting...</p>

        </div>
      );
    }

    if (
      health ===
      "authentication-required"
    ) {

      return (
        <div
          className="bc-simple-state"
          role="alert"
        >

          <LockKeyhole size={30} />

          <h3>RMS session required</h3>

          <p>
            Please sign in to Bharat RMS
            again to continue.
          </p>

          {typeof goDashboardHome ===
            "function" && (

            <button
              type="button"
              className="bc-button bc-button-secondary"
              onClick={goDashboardHome}
            >
              Return to Dashboard
            </button>

          )}

        </div>
      );
    }

    if (health === "forbidden") {

      return (
        <div
          className="bc-simple-state"
          role="alert"
        >

          <ShieldCheck size={30} />

          <h3>Access restricted</h3>

          <p>
            Contact your administrator
            for Bharat Connect access.
          </p>

        </div>
      );
    }

    if (
      health === "disabled" ||
      health === "unavailable"
    ) {

      return (
        <div
          className="bc-simple-state"
          role="alert"
        >

          <AlertCircle size={29} />

          <h3>
            {health === "disabled"
              ? "Bharat Connect is disabled"
              : "Connection unavailable"}
          </h3>

          {healthError && (
            <p>{healthError}</p>
          )}

          <button
            type="button"
            className="bc-button bc-button-primary"
            onClick={() => checkHealth()}
          >

            <RefreshCw size={15} />

            Retry

          </button>

        </div>
      );
    }

    return null;
  };

  /* =======================================================
     CHAT-FIRST PAGE
  ======================================================= */

  return (

    <main
      ref={rootRef}
      className={[
        "bc-root",
        "bc-chat-first",

        isConversation &&
        isAvailable
          ? "bc-chat-first-conversations"
          : "",

      ].filter(Boolean).join(" ")}
    >

      {/* COMPACT NAVIGATION */}

      <div className="bc-simple-topbar">

        <div className="bc-simple-brand">

          <MessageSquare
            size={22}
            strokeWidth={2}
          />

          <h1>Bharat Connect</h1>

        </div>

        <div className="bc-simple-top-actions">

          <nav
            className="bc-simple-navigation"
            aria-label="Bharat Connect"
          >

            {tabs.map((tab) => {

              const Icon = tab.icon;

              const selected =
                activeTab === tab.key ||
                (
                  isOAuth &&
                  tab.key === "accounts"
                );

              return (

                <button
                  key={tab.key}
                  type="button"

                  className={[
                    "bc-simple-tab",

                    selected
                      ? "bc-simple-tab-active"
                      : "",

                  ].filter(Boolean).join(" ")}

                  onClick={() =>
                    openTab(tab.key)
                  }

                  disabled={
                    !isAvailable ||
                    isOAuth ||
                    Boolean(composer)
                  }

                  aria-current={
                    selected
                      ? "page"
                      : undefined
                  }

                >

                  <Icon size={16} />

                  <span>{tab.label}</span>

                </button>

              );

            })}

          </nav>

          {isAvailable &&
            !writeEnabled && (

              <span
                className="bc-simple-readonly"
                title="Email sending is temporarily disabled"
                aria-label="Email sending disabled"
              >

                <ShieldCheck size={14} />

                <span>Read only</span>

              </span>

            )}

        </div>

      </div>

      {/* ACTIVE WORKSPACE */}

      <div className="bc-content bc-simple-content">

        {!isAvailable &&
          renderSystemState()}

        {isAvailable && (

          <div

            className={[
              "bc-module-content",

              `bc-module-${activeTab}`,

              "bc-simple-module",

            ].join(" ")}

            key={activeTab}

          >

            {renderContent()}

          </div>

        )}

      </div>

      {/* EXISTING EMAIL COMPOSER */}

      {composer && isAvailable && (

        <BharatConnectCompose

          initial={composer}

          writeEnabled={writeEnabled}

          onClose={() =>
            setComposer(null)
          }

        />

      )}

    </main>

  );
}

/* =========================================================
   ENTRY COMPONENT

   Reset workspace when the authenticated RMS user
   or role changes.
========================================================= */

function BharatConnectPage({
  user,
  goDashboardHome,
}) {

  const sessionKey = [
    getUserId(user),
    getUserRole(user),
  ].join(":");

  return (

    <BharatConnectWorkspace

      key={sessionKey}

      user={user}

      goDashboardHome={
        goDashboardHome
      }

    />

  );
}

export default BharatConnectPage;