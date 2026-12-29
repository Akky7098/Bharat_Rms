
export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;

  /* =========================================================
     DEVELOPMENT PROTECTION

     Disable service worker registration during local
     development to prevent stale cached frontend assets.

     Production PWA functionality remains unchanged.
  ========================================================= */

  if (process.env.NODE_ENV !== "production") {
    return;
  }

  const register = async () => {
    try {
      const registration =
        await navigator.serviceWorker.register(
          "/bharat-rms-sw-v5.js",
          {
            scope: "/",
          }
        );

      console.log(
        "Bharat RMS Service Worker Registered",
        registration
      );
    } catch (err) {
      console.error(
        "Service Worker Registration Failed",
        err
      );
    }
  };

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener(
      "load",
      register,
      { once: true }
    );
  }
}
