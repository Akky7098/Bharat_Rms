import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";

import {
  completeBharatConnectOAuth,
  getBharatConnectErrorMessage,
} from "../../services/bharatConnectService";

/* ==========================================================
   REMOVE OAUTH PARAMETERS FROM URL
========================================================== */

function clearOAuthParameters() {
  const url = new URL(window.location.href);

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

/* ==========================================================
   GOOGLE OAUTH CALLBACK
========================================================== */

function BharatConnectOAuth({
  onComplete,
  writeEnabled = false,
}) {

  const started = useRef(false);

  const [status, setStatus] =
    useState("checking");

  const [error, setError] =
    useState("");

  /* ========================================================
     COMPLETE GOOGLE AUTHORIZATION
  ======================================================== */

  useEffect(() => {

    /*
     * IMPORTANT:
     *
     * Wait until the parent component completes its
     * authenticated API health check.
     *
     * Do not mark OAuth as started.
     * Do not remove the authorization code.
     * Do not reject authorization while authentication
     * is still being initialized.
     */

    if (!writeEnabled) {
      return;
    }

    /*
     * Prevent duplicate requests from React effects.
     */

    if (started.current) {
      return;
    }

    started.current = true;

    const complete = async () => {

      setStatus("checking");
      setError("");

      const url = new URL(
        window.location.href
      );

      const query = url.searchParams;

      const hashQuery =
        new URLSearchParams(
          url.hash.split("?")[1] ?? ""
        );

      const code =
        query.get("code") ??
        hashQuery.get("code");

      const state =
        query.get("state") ??
        hashQuery.get("state");

      const oauthError =
        query.get("error") ??
        hashQuery.get("error");

      /* ====================================================
         CHECK GOOGLE AUTHORIZATION RESPONSE
      ==================================================== */

      if (oauthError) {

        setStatus("error");

        setError(
          oauthError === "access_denied"
            ? "Google authorization was cancelled."
            : "Google authorization could not be completed."
        );

        clearOAuthParameters();

        return;
      }

      /* ====================================================
         VALIDATE AUTHORIZATION PARAMETERS
      ==================================================== */

      if (!code || !state) {

        setStatus("error");

        setError(
          "Google authorization response is incomplete. Please connect Gmail again."
        );

        clearOAuthParameters();

        return;
      }

      /* ====================================================
         COMPLETE AUTHORIZATION THROUGH BACKEND

         The backend validates:
         - RMS authentication
         - OAuth state
         - Account ownership
         - Google permissions
         - Authorization code
      ==================================================== */

      try {

        const response =
          await completeBharatConnectOAuth({
            code,
            state,
          });

        if (
          response?.success === false
        ) {
          throw new Error(
            response.message ||
            "Google authorization failed."
          );
        }

        setStatus("success");

      } catch (err) {

        setStatus("error");

        setError(
          getBharatConnectErrorMessage(err)
        );

      } finally {

        /*
         * Remove OAuth parameters only after the
         * authorization attempt has finished.
         */

        clearOAuthParameters();

      }
    };

    complete();

  }, [writeEnabled]);

  /* ========================================================
     RETURN TO GMAIL ACCOUNTS
  ======================================================== */

  const returnToAccounts = () => {

    clearOAuthParameters();

    if (
      typeof onComplete === "function"
    ) {
      onComplete();
    }
  };

  /* ========================================================
     WAITING FOR AUTHENTICATED API
  ======================================================== */

  const waitingForApi =
    !writeEnabled &&
    status === "checking";

  /* ========================================================
     CALLBACK STATUS
  ======================================================== */

  return (

    <section className="bc-panel bc-placeholder">

      <div className="bc-placeholder-icon">

        {status === "checking" ? (

          <Loader2
            size={35}
            className="bc-spin"
          />

        ) : status === "success" ? (

          <CheckCircle2 size={35} />

        ) : (

          <AlertCircle size={35} />

        )}

      </div>

      <span className="bc-eyebrow">

        GOOGLE ACCOUNT AUTHORIZATION

      </span>

      <h2>

        {waitingForApi

          ? "Waiting for Secure API Connection"

          : status === "checking"

          ? "Completing Gmail Connection"

          : status === "success"

          ? "Authorization Completed"

          : "Authorization Unavailable"}

      </h2>

      <p
        role={
          status === "error"
            ? "alert"
            : "status"
        }
      >

        {waitingForApi

          ? "Waiting for Bharat Connect authentication and API availability."

          : status === "checking"

          ? "Please wait while Bharat Connect verifies your account."

          : status === "success"

          ? "Your Gmail account has been connected successfully. Administrator approval may still be required before synchronization begins."

          : error}

      </p>

      {(status !== "checking" ||
        waitingForApi) && (

        <button
          type="button"
          className="bc-button bc-button-primary"
          onClick={returnToAccounts}
        >

          <ShieldCheck size={16} />

          Return to Gmail Accounts

        </button>

      )}

    </section>

  );
}

export default BharatConnectOAuth;