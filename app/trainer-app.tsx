"use client";

import { useEffect } from "react";

/**
 * The trainer is a plain-DOM app (src/main.ts) that renders into #app and
 * routes on the URL hash. React only provides the empty container; the app is
 * loaded in the browser after hydration, so none of it runs on the server.
 */
export function TrainerApp() {
  useEffect(() => {
    // A module runs once however often it's imported, so React's double
    // effect in development doesn't start the app twice.
    void import("../src/main");
  }, []);
  return <div id="app" />;
}
