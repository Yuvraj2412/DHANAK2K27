"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

const TRACK_SRC = "/sounds/Saffron_and_Satin.mp3";
const TRACK_VOLUME = 0.1;

const MusicContext = createContext({
  playing: false,
  muted: true,
  toggle: () => {},
});

export const useMusic = () => useContext(MusicContext);

// Mounted once in the root layout so playback persists across client-side
// navigation. Audio is lazily initialized ONLY when the user clicks the vinyl
// disc toggle (instead of eagerly downloading the 2.3 MB MP3 muted on every
// page load), keeping initial network payloads lean while preserving instant
// one-click play/pause behavior.
export function MusicProvider({ children }) {
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const audioRef = useRef(null);
  const userPausedRef = useRef(true);

  const ensureAudio = useCallback(() => {
    if (audioRef.current) return audioRef.current;

    const audio = new Audio(TRACK_SRC);
    audio.loop = true;
    audio.volume = TRACK_VOLUME;
    audio.preload = "none";
    audioRef.current = audio;

    const onPause = () => {
      if (userPausedRef.current || document.hidden) return;
      audio.play().catch(() => {});
    };
    audio.addEventListener("pause", onPause);
    audio._cleanupPause = () => audio.removeEventListener("pause", onPause);

    return audio;
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (document.hidden) {
        audio.pause();
      } else if (!userPausedRef.current) {
        audio.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      const audio = audioRef.current;
      if (audio) {
        audio._cleanupPause?.();
        audio.pause();
        audio.src = "";
        audioRef.current = null;
      }
    };
  }, []);

  const toggle = useCallback(() => {
    const audio = ensureAudio();
    if (!audio) return;

    if (audio.paused || audio.muted) {
      userPausedRef.current = false;
      audio.muted = false;
      audio.volume = TRACK_VOLUME;
      audio
        .play()
        .then(() => {
          setPlaying(true);
          setMuted(false);
        })
        .catch(() => {});
    } else {
      userPausedRef.current = true;
      audio.pause();
      setPlaying(false);
    }
  }, [ensureAudio]);

  return (
    <MusicContext.Provider value={{ playing, muted, toggle }}>
      {children}
    </MusicContext.Provider>
  );
}
