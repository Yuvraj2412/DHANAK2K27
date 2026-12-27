"use client";

import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { useState, useEffect, useRef } from "react";
import { ShoppingCart, Check } from "lucide-react";
import FetchIntro from "@/app/components/FetchIntro";
import { getCatalogItem } from "@/lib/catalogStore";
import useSound from "@/app/hooks/useSound";
import { useAuth } from "@/app/context/AuthContext";
import { useCart } from "@/app/context/CartContext";
import useProfile from "@/app/hooks/useProfile";
import useIsTouch from "@/app/hooks/useIsTouch";
import useCapacity from "@/app/hooks/useCapacity";
import { showCartToast } from "@/lib/cartToast";
import { parsePriceLabel } from "@/lib/parsePriceLabel";
import { isProfileComplete, promptProfileCompletion } from "@/lib/profileCompletion";
import { MERCH_CLOSED } from "@/app/accommodation/merchData";
import EvergreenCountdown from "@/app/components/EvergreenCountdown";
import TeamReminderModal from "@/app/components/TeamReminderModal";
import { supabase } from "@/lib/supabaseClient";

const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/* ── Digital Interference Text Wrapper ─────────────────────── */
function InterferenceText({
  children,
  className = "",
  style = {},
}) {
  return (
    <span className={`digital-interference scanline-sweep digital-flicker ${className}`} style={{ ...style, position: "relative" }}>
      <span className="glitch-text" data-text={typeof children === "string" ? children : ""}>
        {children}
      </span>
    </span>
  );
}

function useReveal(threshold = 0.01) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) setVisible(true); },
      { threshold }
    );
    obs.observe(el);
    const fallback = setTimeout(() => setVisible(true), 350);
    return () => {
      obs.disconnect();
      clearTimeout(fallback);
    };
  }, [threshold]);

  return { ref, visible };
}

function ScrambleText({ text, color, delay = 0 }) {
  const [display, setDisplay] = useState(text.split("").map(() => "\u00A0").join(""));

  useEffect(() => {
    setDisplay(text.split("").map(() => CHARS[Math.floor(Math.random() * CHARS.length)]).join(""));
    const target = text.split("");
    let frame = 0;
    const total = 22;
    const timer = setTimeout(() => {
      const iv = setInterval(() => {
        frame++;
        const p = frame / total;
        setDisplay(target.map((c, i) => {
          if (c === " ") return " ";
          if (p > (i / target.length) * 0.6 + 0.35) return c;
          return CHARS[Math.floor(Math.random() * CHARS.length)];
        }).join(""));
        if (frame >= total) { clearInterval(iv); setDisplay(text); }
      }, 40);
    }, delay);
    return () => clearTimeout(timer);
  }, [text, delay]);

  return <span style={{ color }}>{display}</span>;
}

function CinematicBox({
  title,
  accentColor,
  glowColor,
  children,
  delay = 0,
}) {
  const { ref, visible } = useReveal(0.05);
  const boxRef = useRef(null);
  const [mousePos, setMousePos] = useState({ x: 0.5, y: 0.5 });
  const playGlass = useSound("/sounds/glass.wav", 0.025);
  const [hovered, setHovered] = useState(false);
  const isTouch = useIsTouch();

  // Two-way on-screen tracker (unlike `visible` above, which is a one-way
  // reveal-once flag for the entrance animation) — a detail page stacks
  // several of these boxes, and every one used to keep its own permanent
  // window mousemove listener (with a synchronous getBoundingClientRect
  // read + a React re-render) attached for the component's entire
  // lifetime, whether on-screen or scrolled far past. That's heavy enough
  // main-thread work to stall scroll until another mousemove forced a
  // repaint. Now only the box actually in view pays for it.
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0 });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    // Mouse-follow spotlight/tilt is a desktop hover effect — no pointer to
    // track on touch, and no point tracking it while off-screen — skip
    // attaching the listener entirely.
    if (isTouch || !onScreen) return;
    const el = boxRef.current;
    if (!el) return;
    let frame = null;
    const handle = (e) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const r = el.getBoundingClientRect();
        setMousePos({
          x: (e.clientX - r.left) / r.width,
          y: (e.clientY - r.top) / r.height,
        });
      });
    };
    window.addEventListener("mousemove", handle, { passive: true });
    return () => {
      window.removeEventListener("mousemove", handle);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [isTouch, onScreen]);

  const tx = (mousePos.y - 0.5) * 3;
  const ty = (mousePos.x - 0.5) * -3;

  return (
    <div ref={ref}>
      <div
        ref={boxRef}
        className="cinematic-box hover-anim"
        onMouseEnter={() => { playGlass(); setHovered(true); }}
        onMouseLeave={() => setHovered(false)}
        style={{
          position: "relative",
          borderRadius: "24px",
          overflow: "visible",
          padding: "2.5rem",
          opacity: visible ? 1 : 0,
          transform: visible
            ? hovered
              ? `perspective(1200px) rotateX(${tx * 0.5}deg) rotateY(${ty * 0.5}deg) translateY(-12px) scale(1.03) translateZ(30px)`
              : `perspective(1200px) rotateX(${tx}deg) rotateY(${ty}deg) translateY(0) scale(1)`
            : `perspective(1200px) rotateX(0deg) rotateY(0deg) translateY(50px) scale(0.9)`,
          clipPath: visible ? "inset(0 0 0 0)" : "inset(0 100% 0 0)",
          transition: visible
            ? hovered
              ? "transform 0.4s cubic-bezier(0.23,1,0.32,1), opacity 0.8s cubic-bezier(0.23,1,0.32,1), box-shadow 0.4s ease, clip-path 1s cubic-bezier(0.23,1,0.32,1)"
              : "transform 0.5s cubic-bezier(0.23,1,0.32,1), opacity 0.8s cubic-bezier(0.23,1,0.32,1), box-shadow 0.5s ease, clip-path 1s cubic-bezier(0.23,1,0.32,1)"
            : "transform 0.12s ease-out, opacity 0.3s ease-in, clip-path 0.3s ease-in",
          willChange: "transform, opacity",
          background: `linear-gradient(135deg, ${accentColor}25 0%, rgba(0,0,0,0.88) 50%, ${accentColor}18 100%)`,
          backgroundSize: "200% 200%",
          animation: visible ? "boxGradientShift 4s ease-in-out infinite alternate" : "none",
          border: `1px solid ${hovered ? accentColor + "99" : accentColor + "55"}`,
          boxShadow: hovered
            ? `0 20px 60px ${accentColor}40, 0 0 40px ${accentColor}20, inset 0 1px 0 rgba(255,255,255,0.1)`
            : `0 4px 20px ${accentColor}15`,
        }}
      >
        {/* Animated border, mouse spotlight/glow — desktop hover-only, hidden on touch via CSS */}
        <div className="hover-fx">
            <div
              style={{
                position: "absolute",
                top: "-2px",
                left: "-2px",
                right: "-2px",
                bottom: "-2px",
                borderRadius: "26px",
                padding: "1.5px",
                background: `conic-gradient(from ${(mousePos.x * 360)}deg, ${accentColor}00, ${accentColor}55, ${accentColor}00, ${accentColor}33, ${accentColor}00)`,
                WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
                WebkitMaskComposite: "xor",
                maskComposite: "exclude",
                pointerEvents: "none",
                opacity: 0.85,
              }}
            />

            {/* Ambient glow — broad */}
            <div
              style={{
                position: "absolute",
                inset: "-50%",
                background: `radial-gradient(circle at ${mousePos.x * 100}% ${mousePos.y * 100}%, ${glowColor} 0%, transparent 40%)`,
                opacity: visible ? 0.2 : 0,
                transition: "opacity 1.5s ease",
                pointerEvents: "none",
              }}
            />

            {/* Mouse spotlight — tight, bright */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: `radial-gradient(circle 180px at ${mousePos.x * 100}% ${mousePos.y * 100}%, ${accentColor}50 0%, ${accentColor}20 30%, transparent 70%)`,
                opacity: visible ? 1 : 0,
                transition: "opacity 0.6s ease",
                pointerEvents: "none",
                borderRadius: "24px",
              }}
            />

            {/* Mouse edge highlight */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: `radial-gradient(circle 100px at ${mousePos.x * 100}% ${mousePos.y * 100}%, rgba(255,255,255,0.08) 0%, transparent 60%)`,
                opacity: visible ? 1 : 0,
                pointerEvents: "none",
                borderRadius: "24px",
              }}
            />
        </div>

        {/* Grid */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage: `linear-gradient(${accentColor}08 1px, transparent 1px), linear-gradient(90deg, ${accentColor}08 1px, transparent 1px)`,
            backgroundSize: "40px 40px",
            backgroundPosition: `${mousePos.x * 30}px ${mousePos.y * 30}px`,
            pointerEvents: "none",
            borderRadius: "24px",
          }}
        />

        {/* Scan lines */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage: "repeating-linear-gradient(0deg, transparent, transparent 3px, rgba(255,255,255,0.01) 3px, rgba(255,255,255,0.01) 4px)",
            pointerEvents: "none",
            borderRadius: "24px",
          }}
        />

        {/* Pulse glow */}
        <div
          className="hover-anim"
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "24px",
            boxShadow: `inset 0 0 60px ${accentColor}0a, inset 0 0 120px ${accentColor}06`,
            animation: visible ? "boxPulse 4s ease-in-out infinite alternate" : "none",
            pointerEvents: "none",
          }}
        />

        {/* Floating particles — desktop ambience only, hidden on touch via CSS */}
        {visible && Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="hover-fx"
            style={{
              position: "absolute",
              width: `${1 + (i % 3)}px`,
              height: `${1 + (i % 3)}px`,
              borderRadius: "50%",
              background: accentColor,
              opacity: 0.2,
              left: `${(i * 13.7) % 100}%`,
              top: `${(i * 17.3) % 100}%`,
              animation: `floatBox ${5 + (i % 3)}s ease-in-out ${i * 0.5}s infinite alternate`,
              pointerEvents: "none",
            }}
          />
        ))}

        {/* Corner brackets */}
        {[
          { top: "10px", left: "10px", borderTop: `2px solid ${accentColor}`, borderLeft: `2px solid ${accentColor}` },
          { top: "10px", right: "10px", borderTop: `2px solid ${accentColor}`, borderRight: `2px solid ${accentColor}` },
          { bottom: "10px", left: "10px", borderBottom: `2px solid ${accentColor}`, borderLeft: `2px solid ${accentColor}` },
          { bottom: "10px", right: "10px", borderBottom: `2px solid ${accentColor}`, borderRight: `2px solid ${accentColor}` },
        ].map((pos, i) => (
          <div
            key={i}
            style={{
              position: "absolute",
              width: "22px",
              height: "22px",
              opacity: visible ? 0.5 : 0,
              transition: `opacity 0.5s ease ${delay + 0.3 + i * 0.08}s`,
              ...pos,
            }}
          />
        ))}

        {/* Title */}
        {title && (
          <div style={{ position: "relative", zIndex: 2, marginBottom: "1.5rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.8rem" }}>
              <div
                style={{
                  width: visible ? "40px" : "0px",
                  height: "2px",
                  background: `linear-gradient(90deg, ${accentColor}, transparent)`,
                  transition: `width 0.6s ease ${delay + 0.2}s`,
                  boxShadow: `0 0 12px ${accentColor}60`,
                }}
              />
              <h2
                style={{
                  fontFamily: "var(--font-anton), sans-serif",
                  fontSize: "1.15rem",
                  fontWeight: 400,
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  margin: 0,
                  textShadow: `0 0 30px ${glowColor}`,
                }}
              >
                <InterferenceText>
                  <ScrambleText text={title} color={accentColor} delay={delay * 1000 + 200} />
                </InterferenceText>
              </h2>
            </div>
          </div>
        )}

        {/* Content */}
        <div style={{ position: "relative", zIndex: 2 }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export default function EventFullDetail({ id: propId }) {
  const params = useParams();
  const router = useRouter();
  const id = propId ?? params?.id;
  const [cardState, setCardState] = useState({ id: null, data: null });
  const cardLoading = cardState.id !== id;
  const card = cardLoading ? null : cardState.data;
  const ambientGlowRef = useRef(null);

  // Client-side navigation between two event detail pages (e.g. clicking a
  // "related event" card) keeps this same component mounted with only `id`
  // changing, so the browser's scroll position carries over from wherever
  // the reader was on the previous event — force it back to the top for
  // every event id instead.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);

  useEffect(() => {
    let active = true;
    getCatalogItem("event", id).then((found) => {
      if (active) {
        setCardState({ id, data: found });
      }
    });
    return () => {
      active = false;
    };
  }, [id]);

  const { user } = useAuth();
  const { items, addItem, hasItem, isRegistered: isPaidFor } = useCart();
  const { profile } = useProfile();
  const [paidState, setPaidState] = useState({ userId: null, ids: [] });
  const paidWorkshopIds = user?.id && paidState.userId === user.id ? paidState.ids : [];

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    fetch(`/api/get-registrations?user_id=${encodeURIComponent(user.id)}`)
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        const reg = json?.data;
        if (["paid", "team"].includes(reg?.payment_status) && Array.isArray(reg.workshop_ids)) {
          setPaidState({ userId: user.id, ids: reg.workshop_ids });
        } else {
          setPaidState({ userId: user.id, ids: [] });
        }
      })
      .catch(() => {
        if (active) setPaidState({ userId: user.id, ids: [] });
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  const isRegistered = card ? paidWorkshopIds.includes(card.id) : false;
  const { remaining } = useCapacity();
  const isClosed = !isRegistered && remaining(card) <= 0;

  const teamCheckKey = isRegistered && card && Number(card.groupSize) > 1 && user?.id
    ? `${user.id}:${card.id}`
    : null;
  const [teamCheckState, setTeamCheckState] = useState({ key: null, incomplete: false });
  const teamIncomplete = teamCheckKey !== null && teamCheckState.key === teamCheckKey
    ? teamCheckState.incomplete
    : false;
  const [showTeamModal, setShowTeamModal] = useState(false);

  useEffect(() => {
    if (!teamCheckKey || !card) return;
    let active = true;
    (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return;
      const res = await fetch(`/api/team?eventId=${encodeURIComponent(card.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (active && json.success) {
        setTeamCheckState({ key: teamCheckKey, incomplete: !json.data?.team?.confirmed });
      }
    })();
    return () => {
      active = false;
    };
  }, [teamCheckKey, card]);

  const playGlitch = useSound("/sounds/glitch.wav", 0.1, 0.15);
  const playClick = useSound("/sounds/click.wav", 0.125, 0.08);

  const cartKey = card ? `event:${card.id}` : null;
  const inCart = cartKey ? hasItem(cartKey) : false;

  const toCartItem = () => ({
    key: cartKey,
    id: card.id,
    kind: "event",
    ticketId: card.ticketId,
    title: card.title,
    subtitle: card.subtitle,
    priceLabel: card.price,
    unitPrice: parsePriceLabel(card.price),
    groupSize: card.groupSize || 1,
    image: card.image,
    accentColor: card.accentColor,
  });

  const handleAddToCart = () => {
    if (!card || inCart || isClosed || isRegistered) return;
    if (!user) {
      playClick();
      router.push(`/login?redirect=${encodeURIComponent(`/events/${card.id}`)}`);
      return;
    }
    if (!isProfileComplete(profile)) {
      playClick();
      showCartToast("Please complete your profile before registering");
      promptProfileCompletion();
      router.push("/profile");
      return;
    }
    playGlitch();
    addItem(toCartItem());
    showCartToast("Added to cart");
  };

  // Registering no longer books/pays instantly — it just adds the event to
  // the shared cart, same as the cart icon button. If they have no merch yet
  // (neither in the cart nor already bought), take them to /merch next;
  // the toast stays up across the navigation with a link back to /cart.
  const handleRegisterNow = async () => {
    playClick();
    if (!card || isClosed || inCart || isRegistered) return;
    if (!user) {
      router.push(`/login?redirect=${encodeURIComponent(`/events/${card.id}`)}`);
      return;
    }
    if (!isProfileComplete(profile)) {
      showCartToast("Please complete your profile before registering");
      promptProfileCompletion();
      router.push("/profile");
      return;
    }
    // Navigating away mid-request aborts the in-flight cart upsert (surfaces
    // as a "Failed to fetch" console error) — wait for it to land first.
    await addItem(toCartItem());
    const hasMerch = MERCH_CLOSED || items.some((i) => i.kind === "merch") || isPaidFor("merch-tshirt");
    if (hasMerch) {
      showCartToast("Added to cart");
    } else {
      showCartToast("Added to cart — grab your fest merch too!");
      router.push("/merch");
    }
  };

  useEffect(() => {
    // Was React state (setMousePos) re-rendering this whole page — with
    // every CinematicBox, its gradients, etc. underneath — on every single
    // mousemove pixel, completely unthrottled. That's the main-thread cost
    // that was stalling scroll. Now it mutates the one element that
    // actually needs it directly, rAF-throttled, with no React re-render
    // at all.
    let frame = null;
    const handle = (e) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const el = ambientGlowRef.current;
        if (!el) return;
        const x = (e.clientX / window.innerWidth) * 100;
        const y = (e.clientY / window.innerHeight) * 100;
        el.style.background = `radial-gradient(ellipse at ${x}% ${y}%, ${card?.accentColor || "#a855f7"}12 0%, transparent 45%)`;
      });
    };
    window.addEventListener("mousemove", handle, { passive: true });
    return () => {
      window.removeEventListener("mousemove", handle);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [card?.accentColor]);

  if (cardLoading) {
    return <FetchIntro loading label="Loading Event" accentColor="#a855f7" />;
  }

  if (!card) {
    return (
      <div className="flex h-screen items-center justify-center bg-black text-white">
        <div className="text-center">
          <h1 className="text-4xl font-bold mb-4">Event Not Found</h1>
          <Link href="/events" className="text-cyan-400 hover:underline">
            Back to Events
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: "relative", color: "#fff", overflowX: "hidden", maxWidth: "100vw" }} className="overflow-y-hidden">
      {/* Ambient background music — loops while on this page */}


      {/* Background */}
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: -10,
          background: "#030304",
        }}
      />

      {/* Ambient gradient — background is mutated directly by the mousemove
          handler above via ambientGlowRef, not React state, so moving the
          mouse doesn't re-render this page. */}
      <div
        ref={ambientGlowRef}
        style={{
          position: "fixed",
          inset: "-30%",
          background: `radial-gradient(ellipse at 50% 50%, ${card.accentColor}12 0%, transparent 45%)`,
          transition: "background 0.6s ease",
          pointerEvents: "none",
          zIndex: -5,
        }}
      />

      {/* Back button */}
      <div style={{ position: "fixed", bottom: "1.5rem", left: "1.5rem", zIndex: 50, perspective: "600px" }}>
        <Link
          href="/events"
          onClick={() => playClick()}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.6rem",
            padding: "0.7rem 1.5rem",
            borderRadius: "40px",
            border: `1.5px solid ${card.accentColor}55`,
            background: `linear-gradient(135deg, ${card.accentColor}18, rgba(0,0,0,0.6))`,
            backdropFilter: "blur(16px)",
            color: card.accentColor,
            fontSize: "0.75rem",
            fontWeight: 600,
            letterSpacing: "0.1em",
            textDecoration: "none",
            transition: "all 0.4s cubic-bezier(0.23, 1, 0.32, 1)",
            boxShadow: `0 4px 20px ${card.accentColor}20, inset 0 1px 0 rgba(255,255,255,0.05)`,
            transformStyle: "preserve-3d",
            fontStyle: "italic",
            textTransform: "uppercase",
            fontFamily: 'var(--font-display), sans-serif',
          }}
          onMouseEnter={(e) => {
            playGlitch();
            e.currentTarget.style.transform = "translateZ(20px) scale(1.06) translateX(-6px)";
            e.currentTarget.style.background = `linear-gradient(135deg, ${card.accentColor}40, ${card.accentColor}15)`;
            e.currentTarget.style.borderColor = card.accentColor;
            e.currentTarget.style.boxShadow = `0 10px 40px ${card.accentColor}50, 0 0 50px ${card.accentColor}25, inset 0 1px 0 rgba(255,255,255,0.15)`;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = "translateZ(0) scale(1) translateX(0)";
            e.currentTarget.style.background = `linear-gradient(135deg, ${card.accentColor}18, rgba(0,0,0,0.6))`;
            e.currentTarget.style.borderColor = `${card.accentColor}55`;
            e.currentTarget.style.boxShadow = `0 4px 20px ${card.accentColor}20, inset 0 1px 0 rgba(255,255,255,0.05)`;
          }}
        >
          <span style={{ transition: "transform 0.3s ease", display: "inline-block" }}>&larr;</span>
          <span>Back to Events</span>
        </Link>
      </div>

      {/* Content — zIndex 10 ensures it renders above IlluminatedTileBackdrop (z-[1]) */}
      <div style={{ position: "relative", zIndex: 10, maxWidth: "1100px", margin: "0 auto", padding: "7.5rem 1.5rem 6rem" }}>
        {/* ── Hero Header ──────────────────────────────────── */}
        <div style={{ marginBottom: "3rem" }}>
          <CinematicBox title="" accentColor={card.accentColor} glowColor={card.glowColor} delay={0}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "2rem" }}>
              <div style={{ flex: 1 }}>
                <span
                  style={{
                    display: "inline-block",
                    padding: "0.3rem 0.9rem",
                    borderRadius: "20px",
                    background: `${card.accentColor}22`,
                    color: card.accentColor,
                    border: `1px solid ${card.accentColor}55`,
                    fontFamily: 'var(--font-display), sans-serif',
                    fontSize: "0.6rem",
                    fontWeight: 700,
                    letterSpacing: "0.2em",
                    textTransform: "uppercase",
                    marginBottom: "1rem",
                  }}
                >
                  <InterferenceText>{card.type}</InterferenceText>
                </span>
                <h1
                  style={{
                    fontFamily: 'var(--font-rubikmono), sans-serif',
                    fontSize: "clamp(1.6rem, 4vw, 2.8rem)",
                    fontWeight: 400,
                    letterSpacing: "0.02em",
                    textTransform: "uppercase",
                    margin: 0,
                    textShadow: `0 0 40px ${card.glowColor}, 0 0 80px ${card.glowColor}44`,
                    lineHeight: 1.25,
                  }}
                >
                  <InterferenceText>
                    <ScrambleText text={card.title} color="#fff" delay={300} />
                  </InterferenceText>
                </h1>
                <p style={{
                  marginTop: "0.8rem",
                  fontSize: "1rem",
                  fontFamily: "var(--font-noto), sans-serif",
                  color: "rgba(255,255,255,0.55)",
                  letterSpacing: "0.02em",
                  lineHeight: 1.6,
                }}>
                  {card.subtitle}
                </p>
                {card.prizePool && (
                  <div
                    className="prize-pool-banner"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "0.6rem",
                      marginTop: "1.2rem",
                      padding: "0.9rem 1.5rem",
                      borderRadius: "14px",
                    }}
                  >
                    <span style={{ fontSize: "1.8rem" }}>🏆</span>
                    <span
                      style={{
                        fontFamily: 'var(--font-display), sans-serif',
                        fontSize: "clamp(1.1rem, 2.4vw, 1.6rem)",
                        fontWeight: 900,
                        letterSpacing: "0.04em",
                        color: "#ffd54f",
                        textShadow: "0 0 20px rgba(255,193,7,0.6)",
                        textTransform: "uppercase",
                      }}
                    >
                      Prize Pool: {card.prizePool}
                    </span>
                  </div>
                )}
                {card.prizePool && (
                  <p
                    style={{
                      marginTop: "0.4rem",
                      textAlign: "center",
                      fontSize: "0.7rem",
                      color: "rgba(255,255,255,0.35)",
                      fontStyle: "italic",
                    }}
                  >
                    *subject to change based on participation
                  </p>
                )}
              </div>
              <div
                style={{
                  width: "70px",
                  height: "70px",
                  borderRadius: "20px",
                  background: `${card.accentColor}18`,
                  border: `1px solid ${card.accentColor}44`,
                  boxShadow: `0 0 40px ${card.accentColor}44`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "2rem",
                  flexShrink: 0,
                }}
              >
                {/^https?:\/\//.test(card.badgeIcon || "") ? (
                  <img src={card.badgeIcon} alt="" loading="lazy" decoding="async" style={{ width: "2.2rem", height: "2.2rem", objectFit: "contain" }} />
                ) : (
                  card.badgeIcon
                )}
              </div>
            </div>
          </CinematicBox>
        </div>

        {/* ── Two Column Layout ────────────────────────────── */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "2rem", alignItems: "start" }}
          className="workshop-detail-grid"
        >
          {/* Left Column */}
          <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
            {/* Image */}
            <CinematicBox title="" accentColor={card.accentColor} glowColor={card.glowColor} delay={0.1}>
              <div className="cinematic-box-bleed" style={{ borderRadius: "16px", overflow: "hidden", height: "225px", position: "relative" }}>
                {card.image ? (
                  <Image
                    src={card.image}
                    alt={card.title}
                    fill
                    sizes="100vw"
                    style={{ objectFit: "cover" }}
                  />
                ) : (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "3rem",
                      background: `linear-gradient(135deg, ${card.accentColor || "#33d6ff"}33, #0a0a0a)`,
                    }}
                  >
                    {card.badgeIcon || "✦"}
                  </div>
                )}
              </div>
            </CinematicBox>

            {/* About */}
            <CinematicBox title="About This Event" accentColor={card.accentColor} glowColor={card.glowColor} delay={0.2}>
              <p style={{
                lineHeight: 1.85,
                color: "rgba(255,255,255,0.65)",
                fontSize: "1rem",
                fontFamily: "var(--font-noto), sans-serif",
                letterSpacing: "0.01em",
              }}>
                {card.description}
              </p>
              {(card.aboutExtra || []).map((para, i) => (
                <p key={i} style={{
                  lineHeight: 1.85,
                  color: "rgba(255,255,255,0.65)",
                  fontSize: "1rem",
                  fontFamily: "var(--font-noto), sans-serif",
                  letterSpacing: "0.01em",
                  marginTop: "1rem",
                }}>
                  {para}
                </p>
              ))}
            </CinematicBox>
          </div>

          {/* Right Column - Sidebar */}
          <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem", position: "sticky", top: "2rem" }}>
            {/* Price Card */}
            <CinematicBox title="" accentColor={card.accentColor} glowColor={card.glowColor} delay={0.15}>
              <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
                <span style={{
                  fontSize: "0.65rem",
                  fontFamily: 'var(--font-noto), sans-serif',
                  color: "rgba(255,255,255,0.4)",
                  letterSpacing: "0.2em",
                  textTransform: "uppercase",
                }}>
                  <InterferenceText>Price</InterferenceText>
                </span>
                <div
                  style={{
                    fontFamily: 'var(--font-display), sans-serif',
                    fontSize: "2.2rem",
                    fontWeight: 700,
                    color: card.accentColor,
                    textShadow: `0 0 30px ${card.glowColor}, 0 0 60px ${card.glowColor}44`,
                    marginTop: "0.3rem",
                    letterSpacing: "0.05em",
                  }}
                >
                  {card.strikePrice && (
                    <span style={{ fontSize: "1.1rem", fontWeight: 500, color: "rgba(255,255,255,0.35)", textDecoration: "line-through", marginRight: "0.5rem" }}>
                      {card.strikePrice}
                    </span>
                  )}
                  <InterferenceText>{card.price}</InterferenceText>
                  <span style={{ fontSize: "0.8rem", fontWeight: 500, color: "rgba(255,255,255,0.4)", marginLeft: "0.4rem" }}>
                    (registration fee)
                  </span>
                </div>
                <EvergreenCountdown className="mt-2 text-[11px] font-bold text-amber-300/90" />
              </div>
              <a
                href={card.brochureUrl || "#"}
                target={card.brochureUrl ? "_blank" : undefined}
                rel="noreferrer"
                onClick={(e) => {
                  if (!card.brochureUrl) e.preventDefault();
                }}
                className="btn-secondary mb-3"
                style={{ width: "100%", opacity: card.brochureUrl ? 1 : 0.5 }}
              >
                Download Brochure
              </a>
              {isRegistered ? (
                <button
                  type="button"
                  onClick={() => teamIncomplete && setShowTeamModal(true)}
                  style={{
                    width: "100%",
                    padding: "0.85rem",
                    borderRadius: "12px",
                    border: `1px solid ${card.accentColor}55`,
                    background: `${card.accentColor}15`,
                    color: card.accentColor,
                    fontFamily: 'var(--font-display), sans-serif',
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    letterSpacing: "0.15em",
                    textTransform: "uppercase",
                    textAlign: "center",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "0.5rem",
                    cursor: teamIncomplete ? "pointer" : "default",
                  }}
                >
                  <Check size={16} />
                  <InterferenceText>
                    {teamIncomplete ? "Registered — Add Teammates" : "Registered"}
                  </InterferenceText>
                </button>
              ) : isClosed ? (
                <div
                  style={{
                    padding: "0.85rem",
                    borderRadius: "12px",
                    border: "1px solid rgba(255,255,255,0.12)",
                    background: "rgba(255,255,255,0.04)",
                    color: "rgba(255,255,255,0.35)",
                    fontFamily: 'var(--font-display), sans-serif',
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    letterSpacing: "0.15em",
                    textTransform: "uppercase",
                    textAlign: "center",
                  }}
                >
                  <InterferenceText>Closed</InterferenceText>
                </div>
              ) : (
                <div style={{ display: "flex", gap: "0.6rem" }}>
                  <button
                    onClick={handleRegisterNow}
                    disabled={inCart}
                    style={{
                      flex: 1,
                      padding: "0.78rem 1.25rem",
                      borderRadius: "10px",
                      border: "1px solid rgba(255,255,255,0.22)",
                      background: card.accentColor,
                      color: "#09090B",
                      fontFamily: 'var(--font-body), sans-serif',
                      fontSize: "0.8rem",
                      fontWeight: 600,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      cursor: inCart ? "default" : "pointer",
                      opacity: inCart ? 0.6 : 1,
                      transition: "transform 0.2s ease, filter 0.2s ease, box-shadow 0.2s ease",
                      boxShadow: "0 2px 10px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.28)",
                    }}
                    onMouseEnter={(e) => {
                      if (inCart) return;
                      playGlitch();
                      e.currentTarget.style.transform = "translateY(-1px)";
                      e.currentTarget.style.filter = "brightness(1.07)";
                      e.currentTarget.style.boxShadow = `0 8px 22px ${card.glowColor}, inset 0 1px 0 rgba(255,255,255,0.35)`;
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.transform = "translateY(0)";
                      e.currentTarget.style.filter = "brightness(1)";
                      e.currentTarget.style.boxShadow = "0 2px 10px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.28)";
                    }}
                  >
                    <InterferenceText>{inCart ? "Added to Cart" : "Register Now"}</InterferenceText>
                  </button>
                  <button
                    onClick={handleAddToCart}
                    aria-label={inCart ? "Already in cart" : "Add to cart"}
                    title={inCart ? "Already in cart" : "Add to cart"}
                    style={{
                      flexShrink: 0,
                      width: "3rem",
                      borderRadius: "10px",
                      border: "1px solid rgba(255,255,255,0.18)",
                      background: inCart ? `${card.accentColor}22` : "rgba(255,255,255,0.04)",
                      color: card.accentColor,
                      cursor: inCart ? "default" : "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      transition: "border-color 0.2s ease, background 0.2s ease",
                    }}
                  >
                    {inCart ? <Check size={18} /> : <ShoppingCart size={18} />}
                  </button>
                </div>
              )}
              <p style={{
                textAlign: "center",
                fontSize: "0.6rem",
                fontFamily: "var(--font-noto), sans-serif",
                color: "rgba(255,255,255,0.3)",
                marginTop: "0.8rem",
                letterSpacing: "0.05em",
              }}>
                Early bird pricing. Limited seats available.
              </p>
            </CinematicBox>

            {/* Event Details */}
            <CinematicBox title="Event Details" accentColor={card.accentColor} glowColor={card.glowColor} delay={0.25}>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
                {[
                  { label: "Duration", value: card.Duration != null ? `${card.Duration} Days` : null },
                  { label: "Total Seats", value: card.Seats != null ? String(card.Seats) : null },
                  { label: "Eligibility", value: card.eligibility || null },
                  { label: "Venue", value: card.venue || null },
                  { label: "Date", value: card.eventDate || null },
                  { label: "Time", value: card.timing || null },
                  { label: "Format", value: card.format || null },
                  { label: "Certificate", value: card.certificate || null },
                ]
                  // A field with no value — whether it was never filled in, or
                  // an admin explicitly skipped/hid it — shouldn't render a
                  // row at all. This used to fall back to placeholder text
                  // ("TBA", "Open to all"), which meant a skipped field's row
                  // kept showing up with a canned value instead of vanishing.
                  .filter((item) => item.value)
                  .map((item) => (
                  <div
                    key={item.label}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      paddingBottom: "0.7rem",
                      borderBottom: "1px solid rgba(255,255,255,0.05)",
                    }}
                  >
                    <span style={{
                      fontSize: "0.7rem",
                      fontFamily: 'var(--font-noto), sans-serif',
                      color: "rgba(255,255,255,0.4)",
                      letterSpacing: "0.1em",
                      textTransform: "uppercase",
                    }}><InterferenceText>{item.label}</InterferenceText></span>
                    <span style={{
                      fontSize: "0.8rem",
                      fontFamily: "var(--font-noto), sans-serif",
                      fontWeight: 600,
                      color: "rgba(255,255,255,0.8)",
                      letterSpacing: "0.03em",
                    }}>{item.value}</span>
                  </div>
                ))}
              </div>
            </CinematicBox>

            {Array.isArray(card.contacts) && card.contacts.length > 0 && (
              <CinematicBox title="Contact" accentColor={card.accentColor} glowColor={card.glowColor} delay={0.28}>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
                  {card.contacts.map((c, i) => (
                    <div
                      key={i}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        paddingBottom: "0.7rem",
                        borderBottom: i === card.contacts.length - 1 ? "none" : "1px solid rgba(255,255,255,0.05)",
                      }}
                    >
                      <div>
                        <span style={{
                          display: "block",
                          fontSize: "0.8rem",
                          fontWeight: 600,
                          color: "rgba(255,255,255,0.85)",
                        }}>{c.name}</span>
                        {c.role && (
                          <span style={{
                            fontSize: "0.65rem",
                            color: "rgba(255,255,255,0.4)",
                            letterSpacing: "0.08em",
                            textTransform: "uppercase",
                          }}>{c.role}</span>
                        )}
                      </div>
                      {c.phone && (
                        <a
                          href={`tel:${c.phone}`}
                          style={{
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            color: card.accentColor,
                            textDecoration: "none",
                          }}
                        >{c.phone}</a>
                      )}
                    </div>
                  ))}
                </div>
              </CinematicBox>
            )}

            {/* Tags */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              {(card.tags || []).map((tag) => (
                <span
                  key={tag}
                  style={{
                    padding: "0.35rem 0.8rem",
                    borderRadius: "20px",
                    background: `${card.accentColor}12`,
                    color: `${card.accentColor}bb`,
                    border: `1px solid ${card.accentColor}28`,
                    fontFamily: 'var(--font-noto), sans-serif',
                    fontSize: "0.55rem",
                    fontWeight: 700,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    fontStyle: "italic",
                  }}
                >
                  <InterferenceText>{tag}</InterferenceText>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes floatBox {
          0% { transform: translateY(0px) translateX(0px); }
          100% { transform: translateY(-15px) translateX(8px); }
        }
        @keyframes boxPulse {
          0% { opacity: 0.4; }
          100% { opacity: 1; }
        }
        @keyframes boxGradientShift {
          0% { background-position: 0% 0%; }
          50% { background-position: 100% 100%; }
          100% { background-position: 0% 0%; }
        }
        @media (min-width: 768px) {
          .workshop-detail-grid {
            grid-template-columns: 1fr 340px !important;
          }
        }
        .cinematic-box-bleed {
          margin: -2.5rem;
          width: calc(100% + 5rem);
        }
        @media (max-width: 767px) {
          .cinematic-box {
            padding: 1.25rem !important;
          }
          .cinematic-box-bleed {
            margin: -1.25rem !important;
            width: calc(100% + 2.5rem) !important;
          }
        }
      `}</style>
      <TeamReminderModal open={showTeamModal} onClose={() => setShowTeamModal(false)} />
    </div>
  );
}
