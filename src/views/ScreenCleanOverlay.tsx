import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { stopScreenClean } from "../lib/mo";

const HOLD_MS = 2000;

type Props = {
  screenIndex: number;
  initialLocked: boolean;
};

export default function ScreenCleanOverlay({ screenIndex, initialLocked }: Props) {
  const [escProgress, setEscProgress] = useState(0);
  const [btnProgress, setBtnProgress] = useState(0);
  const btnTimerRef = useRef<number | null>(null);
  const btnStartRef = useRef<number | null>(null);
  const domEscTimerRef = useRef<number | null>(null);
  const domEscStartRef = useRef<number | null>(null);

  const clearBtnHold = () => {
    if (btnTimerRef.current !== null) {
      window.clearInterval(btnTimerRef.current);
      btnTimerRef.current = null;
    }
    btnStartRef.current = null;
    setBtnProgress(0);
  };

  const clearDomEsc = () => {
    if (domEscTimerRef.current !== null) {
      window.clearInterval(domEscTimerRef.current);
      domEscTimerRef.current = null;
    }
    domEscStartRef.current = null;
    setEscProgress(0);
  };

  const startBtnHold = () => {
    clearBtnHold();
    btnStartRef.current = Date.now();
    btnTimerRef.current = window.setInterval(() => {
      if (btnStartRef.current === null) return;
      const elapsed = Date.now() - btnStartRef.current;
      const pct = Math.min(100, Math.round((elapsed / HOLD_MS) * 100));
      setBtnProgress(pct);
      if (elapsed >= HOLD_MS) {
        clearBtnHold();
        void stopScreenClean();
      }
    }, 40);
  };

  useEffect(() => {
    if (screenIndex !== 0) return;

    const un = listen<{ held: boolean; progress: number }>("clean-screen:esc", (e) => {
      setEscProgress(e.payload.held ? e.payload.progress : 0);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!initialLocked && e.key === "Escape" && domEscStartRef.current === null) {
        domEscStartRef.current = Date.now();
        domEscTimerRef.current = window.setInterval(() => {
          if (domEscStartRef.current === null) return;
          const elapsed = Date.now() - domEscStartRef.current;
          const pct = Math.min(100, Math.round((elapsed / HOLD_MS) * 100));
          setEscProgress(pct);
          if (elapsed >= HOLD_MS) {
            clearDomEsc();
            void stopScreenClean();
          }
        }, 40);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!initialLocked && e.key === "Escape") {
        clearDomEsc();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);

    return () => {
      void un.then((f) => f());
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      clearBtnHold();
      clearDomEsc();
    };
  }, [screenIndex, initialLocked]);

  if (screenIndex !== 0) {
    return (
      <div
        className="clean-screen"
        onContextMenu={(e) => e.preventDefault()}
      />
    );
  }

  const progress = Math.max(escProgress, btnProgress);

  return (
    <div className="clean-screen" onContextMenu={(e) => e.preventDefault()}>
      <div className="clean-panel">
        <div className="clean-title">Mode Bersih Layar & Keyboard</div>
        <div className="clean-badge">
          {initialLocked
            ? "Keyboard & tombol media terkunci penuh"
            : "Layar terkunci · izin Accessibility belum aktif"}
        </div>

        <p className="clean-hint">
          Silakan bersihkan layar dan keyboard dengan aman.
          <br />
          Tahan tombol <strong>Esc</strong> selama 2 detik untuk keluar.
        </p>

        <div className="clean-bar">
          <div className="clean-bar-fill" style={{ width: `${progress}%` }} />
        </div>

        <button
          className="clean-exit-btn"
          onPointerDown={startBtnHold}
          onPointerUp={clearBtnHold}
          onPointerLeave={clearBtnHold}
          onPointerCancel={clearBtnHold}
        >
          {btnProgress > 0 ? `Tahan… ${btnProgress}%` : "Tahan 2 detik untuk keluar"}
        </button>
      </div>
    </div>
  );
}
