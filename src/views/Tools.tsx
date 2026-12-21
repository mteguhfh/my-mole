import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  accessibilityTrusted,
  fetchCaffeinateStatus,
  fetchScreenCleanStatus,
  openAccessibilitySettings,
  runQuickAction,
  startCaffeinate,
  startScreenClean,
  stopCaffeinate,
  type CaffeinateStatus,
  type QuickActionId,
  type ScreenCleanStatus,
} from "../lib/mo";

function formatRemaining(expiresAtMs: number | null, nowMs: number): string {
  if (expiresAtMs == null) return "Tanpa batas";
  const diffSec = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const PRESETS: { label: string; minutes?: number }[] = [
  { label: "30 mnt", minutes: 30 },
  { label: "1 jam", minutes: 60 },
  { label: "2 jam", minutes: 120 },
  { label: "Tanpa batas" },
];

const QUICK_ACTIONS: {
  id: QuickActionId;
  title: string;
  desc: string;
  confirm?: boolean;
  note?: string;
}[] = [
  {
    id: "flush_dns",
    title: "Flush DNS",
    desc: "Bersihkan cache DNS & restart mDNSResponder.",
    note: "Butuh password admin",
  },
  {
    id: "restart_finder",
    title: "Restart Finder",
    desc: "Segarkan Finder bila hang atau ikon bermasalah.",
  },
  {
    id: "restart_dock",
    title: "Restart Dock",
    desc: "Segarkan Dock & preview jendela macOS.",
  },
  {
    id: "empty_trash",
    title: "Kosongkan Trash",
    desc: "Hapus permanen seluruh isi tempat sampah.",
    confirm: true,
  },
];

type Props = {
  active: boolean;
};

export default function Tools({ active }: Props) {
  const [trusted, setTrusted] = useState(false);
  const [cleanStatus, setCleanStatus] = useState<ScreenCleanStatus | null>(null);
  const [caf, setCaf] = useState<CaffeinateStatus>({
    active: false,
    expires_at_ms: null,
    label: null,
  });
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [confirmTrash, setConfirmTrash] = useState(false);

  const refresh = useCallback(async () => {
    const [t, cs, c] = await Promise.allSettled([
      accessibilityTrusted(),
      fetchScreenCleanStatus(),
      fetchCaffeinateStatus(),
    ]);
    if (t.status === "fulfilled") setTrusted(t.value);
    if (cs.status === "fulfilled") setCleanStatus(cs.value);
    if (c.status === "fulfilled") setCaf(c.value);
  }, []);

  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);

  useEffect(() => {
    const unCaf = listen<CaffeinateStatus>("caffeinate:change", (e) => {
      setCaf(e.payload);
    });
    const unClean = listen<{ active: boolean; locked: boolean }>("clean-screen:state", () => {
      void refresh();
    });
    return () => {
      void unCaf.then((f) => f());
      void unClean.then((f) => f());
    };
  }, [refresh]);

  useEffect(() => {
    if (!caf.active || caf.expires_at_ms == null) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (caf.expires_at_ms !== null && now >= caf.expires_at_ms) {
        void refresh();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [caf.active, caf.expires_at_ms, refresh]);

  const handleStartClean = async () => {
    setFeedback(null);
    try {
      await startScreenClean();
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    }
  };

  const handleCaffeinate = async (minutes?: number) => {
    setFeedback(null);
    try {
      const status = await startCaffeinate(minutes);
      setCaf(status);
      setNowMs(Date.now());
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    }
  };

  const handleStopCaffeinate = async () => {
    setFeedback(null);
    try {
      setCaf(await stopCaffeinate());
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    }
  };

  const execQuickAction = async (id: QuickActionId) => {
    setBusyAction(id);
    setFeedback(null);
    try {
      const msg = await runQuickAction(id);
      setFeedback({ ok: true, msg });
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    } finally {
      setBusyAction(null);
      setConfirmTrash(false);
    }
  };

  return (
    <div className="pad stack">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div>
          <h1>Tools</h1>
          <p className="muted small">
            Utilitas praktis macOS: bersihkan layar & keyboard, cegah tidur, dan perbaikan cepat.
          </p>
        </div>
        <button onClick={() => void refresh()}>Periksa ulang</button>
      </header>

      {feedback && (
        <div className={feedback.ok ? "banner-ok" : "err-banner"}>{feedback.msg}</div>
      )}

      <section className="tools-grid">
        <div className="card">
          <div className="row between gap">
            <span className="label">Mode Bersih Layar & Keyboard</span>
            <span className={`badge${trusted ? " live" : " dry"}`}>
              {trusted ? "Kunci penuh siap" : "Akses terbatas"}
            </span>
          </div>
          <p className="small muted">
            Menutup seluruh layar dengan warna hitam pekat agar debu & noda terlihat jelas, serta
            mengunci input keyboard dan tombol media saat dilap. Tahan <strong>Esc</strong> selama
            2 detik untuk keluar.
          </p>
          <p className="tiny muted">
            {trusted
              ? "Izin Accessibility aktif — tombol huruf, shortcut sistem, dan tombol media akan diblokir penuh."
              : "Izin Accessibility belum aktif — layar hitam tetap berjalan, namun untuk memblokir penuh Cmd+Tab / Cmd+Q / tombol media, aktifkan My Mole di Accessibility."}
          </p>
          {cleanStatus?.active && (
            <p className="tiny" style={{ color: "var(--accent)" }}>
              Mode bersih layar sedang aktif.
            </p>
          )}
          <div className="row gap wrap" style={{ marginTop: 4 }}>
            <button className="btn-accent" onClick={() => void handleStartClean()}>
              Mulai Bersih Layar
            </button>
            {!trusted && (
              <button onClick={() => void openAccessibilitySettings()}>
                Buka Pengaturan Accessibility
              </button>
            )}
          </div>
        </div>

        <div className="card">
          <div className="row between gap">
            <span className="label">Keep Awake (Anti-Tidur)</span>
            <span className={`badge${caf.active ? " live" : " dry"}`}>
              {caf.active ? "Aktif" : "Nonaktif"}
            </span>
          </div>
          <p className="small muted">
            Mencegah layar dan Mac tidur otomatis saat unduhan besar, build, atau presentasi
            menggunakan <code>caffeinate -di</code>.
          </p>
          {caf.active && (
            <div className="row between small">
              <span className="muted">Sisa waktu ({caf.label ?? "Aktif"})</span>
              <span className="mono" style={{ color: "var(--accent)" }}>
                {formatRemaining(caf.expires_at_ms, nowMs)}
              </span>
            </div>
          )}
          <div className="row gap wrap" style={{ marginTop: 4 }}>
            {PRESETS.map((p) => (
              <button
                key={p.label}
                className={caf.active && caf.label === p.label ? "toggle-on" : ""}
                onClick={() => void handleCaffeinate(p.minutes)}
              >
                {p.label}
              </button>
            ))}
            {caf.active && (
              <button className="danger" onClick={() => void handleStopCaffeinate()}>
                Matikan
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="stack" style={{ gap: 10 }}>
        <span className="label">Perbaikan Cepat macOS</span>
        <div className="grid">
          {QUICK_ACTIONS.map((a) => (
            <div className="card action-card" key={a.id}>
              <div className="row between gap">
                <strong className="small">{a.title}</strong>
                {a.note && <span className="tiny muted">{a.note}</span>}
              </div>
              <p className="tiny muted grow">{a.desc}</p>
              <button
                className={a.confirm ? "danger" : ""}
                disabled={busyAction !== null}
                onClick={() => (a.confirm ? setConfirmTrash(true) : void execQuickAction(a.id))}
              >
                {busyAction === a.id ? "Menjalankan…" : "Jalankan"}
              </button>
            </div>
          ))}
        </div>
      </section>

      {confirmTrash && (
        <div className="overlay" onClick={() => busyAction === null && setConfirmTrash(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Kosongkan Trash?</h2>
            <p className="small muted">
              Semua file di tempat sampah macOS akan dihapus secara permanen dan tidak bisa
              dikembalikan.
            </p>
            <div className="row gap end">
              <button onClick={() => setConfirmTrash(false)} disabled={busyAction !== null}>
                Batal
              </button>
              <button
                className="danger"
                disabled={busyAction !== null}
                onClick={() => void execQuickAction("empty_trash")}
              >
                {busyAction === "empty_trash" ? "Mengosongkan…" : "Kosongkan Sekarang"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
