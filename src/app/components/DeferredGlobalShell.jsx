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
 * Defers heavy decorative effects (Three.js PhoenixPet, WebGL/2D canvases,
 * cursor spotlight) until first real user interaction so cold initial page
 * loads keep LCP fast, JS payloads lean, and main-thread tasks short—while
 * every interactive visitor immediately gets the full visual effects.
 */
export default function DeferredGlobalShell() {
  const { user } = useAuth();
  const [effectsReady, setEffectsReady] = useState(false);

  useEffect(() => {
    let activated = false;
    const events = ["pointermove", "pointerdown", "scroll", "keydown", "touchstart"];

    const cleanup = () => {
      for (const ev of events) {
        window.removeEventListener(ev, activate);
      }
    };

    const activate = () => {
      if (activated) return;
      activated = true;
      setEffectsReady(true);
      cleanup();
    };

    for (const ev of events) {
      window.addEventListener(ev, activate, { passive: true, once: true });
    }

    return cleanup;
  }, []);

  return (
    <>
      <NetworkStatusToast />
      <CartToast />

      {effectsReady && (
        <>
          <CursorTrialWrapper />
          <PhoenixPet />
          <LavaEruption />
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
