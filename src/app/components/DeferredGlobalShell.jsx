"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useAuth } from "../context/AuthContext";

const CursorTrialWrapper = dynamic(() => import("./CursorTrialWrapper"), {
  ssr: false,
});
const PhoenixPet = dynamic(() => import("./PhoenixPet"), {
  ssr: false,
});
const LavaEruption = dynamic(() => import("./LavaEruption"), {
  ssr: false,
});

const ProfileCompletionModal = dynamic(
  () => import("./ProfileCompletionModal"),
  { ssr: false }
);
const GlobalMealDayModal = dynamic(() => import("./GlobalMealDayModal"), {
  ssr: false,
});
const TeamNudgeWidget = dynamic(() => import("./TeamNudgeWidget"), {
  ssr: false,
});
const NetworkStatusToast = dynamic(() => import("./NetworkStatusToast"), {
  ssr: false,
});
const CartToast = dynamic(() => import("./CartToast"), {
  ssr: false,
});

/**
 * Defers heavy decorative effects (Three.js PhoenixPet, WebGL/2D canvases) and
 * auth-only modals off the initial render critical path so LCP, TBT, and initial
 * JS transfer stay fast while preserving 100% identical visuals once interactive.
 */
export default function DeferredGlobalShell() {
  const { user } = useAuth();
  const [effectsReady, setEffectsReady] = useState(false);

  useEffect(() => {
    let activated = false;
    const activate = () => {
      if (activated) return;
      activated = true;
      setEffectsReady(true);
      cleanup();
    };

    const events = ["pointermove", "pointerdown", "scroll", "keydown", "touchstart"];
    const cleanup = () => {
      for (const ev of events) {
        window.removeEventListener(ev, activate, { passive: true });
      }
      if (idleId !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
      clearTimeout(timerId);
    };

    for (const ev of events) {
      window.addEventListener(ev, activate, { passive: true, once: true });
    }

    let idleId = null;
    const timerId = setTimeout(activate, 2200);
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(activate, { timeout: 2200 });
    }

    return cleanup;
  }, []);

  return (
    <>
      {effectsReady && (
        <>
          <CursorTrialWrapper />
          <PhoenixPet />
          <LavaEruption />
          <NetworkStatusToast />
          <CartToast />
        </>
      )}

      {user && (
        <>
          <ProfileCompletionModal />
          <GlobalMealDayModal />
          <TeamNudgeWidget />
        </>
      )}
    </>
  );
}
