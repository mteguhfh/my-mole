import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  accessibilityTrusted,
  fetchCaffeinateStatus,
  fetchScreenCleanStatus,
  fetchSystemInfo,
  killPortProcess,
  listListeningPorts,
  listStartupItems,
  openAccessibilitySettings,
  reveal,
  runQuickAction,
  startCaffeinate,
  startScreenClean,
  stopCaffeinate,
  toggleStartupItem,
  type CaffeinateStatus,
  type ListeningPort,
  type QuickActionId,
  type ScreenCleanStatus,
  type StartupItem,
  type SystemInfoCategory,
  type SystemInfoPayload,
} from "../lib/mo";

type SubTab = "utilities" | "startup" | "ports" | "sysinfo";
type ScopeFilter = "all" | "user" | "global" | "daemon";

const SUBTAB_STORAGE_KEY = "mole:toolsSubTab";

function getSavedSubTab(): SubTab {
  try {
    const raw = localStorage.getItem(SUBTAB_STORAGE_KEY);
    if (raw === "startup" || raw === "ports" || raw === "sysinfo") return raw;
  } catch {
    /* ignore storage error */
  }
  return "utilities";
}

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

const SYSINFO_CATS: { id: SystemInfoCategory; label: string }[] = [
  { id: "hardware", label: "Hardware" },
  { id: "displays", label: "Grafis & Layar" },
  { id: "memory", label: "Memori" },
  { id: "storage", label: "Penyimpanan" },
  { id: "network", label: "Jaringan" },
  { id: "power", label: "Daya & Baterai" },
  { id: "audio", label: "Audio" },
  { id: "bluetooth", label: "Bluetooth" },
];

type Props = {
  active: boolean;
};

export default function Tools({ active }: Props) {
  const [subTab, setSubTab] = useState<SubTab>(getSavedSubTab);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Utilities state
  const [trusted, setTrusted] = useState(false);
  const [cleanStatus, setCleanStatus] = useState<ScreenCleanStatus | null>(null);
  const [caf, setCaf] = useState<CaffeinateStatus>({
    active: false,
    expires_at_ms: null,
    label: null,
  });
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmTrash, setConfirmTrash] = useState(false);

  // Startup Apps state
  const [startupItems, setStartupItems] = useState<StartupItem[]>([]);
  const [startupLoaded, setStartupLoaded] = useState(false);
  const [startupBusy, setStartupBusy] = useState(false);
  const [togglingLabel, setTogglingLabel] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [startupQuery, setStartupQuery] = useState("");

  // Port Killer state
  const [ports, setPorts] = useState<ListeningPort[]>([]);
  const [portsLoaded, setPortsLoaded] = useState(false);
  const [portsBusy, setPortsBusy] = useState(false);
  const [portQuery, setPortQuery] = useState("");
  const [killTarget, setKillTarget] = useState<ListeningPort | null>(null);
  const [killBusy, setKillBusy] = useState(false);

  // System Info state
  const [sysCat, setSysCat] = useState<SystemInfoCategory>("hardware");
  const [sysCache, setSysCache] = useState<Partial<Record<SystemInfoCategory, SystemInfoPayload>>>(
    {},
  );
  const [sysBusy, setSysBusy] = useState(false);
  const [sysQuery, setSysQuery] = useState("");

  const switchSubTab = useCallback((next: SubTab) => {
    setSubTab(next);
    setFeedback(null);
    try {
      localStorage.setItem(SUBTAB_STORAGE_KEY, next);
    } catch {
      /* ignore storage error */
    }
  }, []);

  const refreshUtilities = useCallback(async () => {
    const [t, cs, c] = await Promise.allSettled([
      accessibilityTrusted(),
      fetchScreenCleanStatus(),
      fetchCaffeinateStatus(),
    ]);
    if (t.status === "fulfilled") setTrusted(t.value);
    if (cs.status === "fulfilled") setCleanStatus(cs.value);
    if (c.status === "fulfilled") setCaf(c.value);
  }, []);

  const loadStartup = useCallback(async () => {
    setStartupBusy(true);
    try {
      const list = await listStartupItems();
      setStartupItems(list);
      setStartupLoaded(true);
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    } finally {
      setStartupBusy(false);
    }
  }, []);

  const loadPorts = useCallback(async () => {
    setPortsBusy(true);
    try {
      const list = await listListeningPorts();
      setPorts(list);
      setPortsLoaded(true);
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    } finally {
      setPortsBusy(false);
    }
  }, []);

  const loadSysInfo = useCallback(async (category: SystemInfoCategory) => {
    setSysBusy(true);
    try {
      const res = await fetchSystemInfo(category);
      setSysCache((prev) => ({ ...prev, [category]: res }));
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    } finally {
      setSysBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    if (subTab === "utilities") void refreshUtilities();
    if (subTab === "startup" && !startupLoaded) void loadStartup();
    if (subTab === "ports" && !portsLoaded) void loadPorts();
    if (subTab === "sysinfo" && !sysCache[sysCat]) void loadSysInfo(sysCat);
  }, [active, subTab, startupLoaded, portsLoaded, sysCat, sysCache, refreshUtilities, loadStartup, loadPorts, loadSysInfo]);

  useEffect(() => {
    const unCaf = listen<CaffeinateStatus>("caffeinate:change", (e) => {
      setCaf(e.payload);
    });
    const unClean = listen<{ active: boolean; locked: boolean }>("clean-screen:state", () => {
      void refreshUtilities();
    });
    return () => {
      void unCaf.then((f) => f());
      void unClean.then((f) => f());
    };
  }, [refreshUtilities]);

  useEffect(() => {
    if (!caf.active || caf.expires_at_ms == null) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (caf.expires_at_ms !== null && now >= caf.expires_at_ms) {
        void refreshUtilities();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [caf.active, caf.expires_at_ms, refreshUtilities]);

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

  const handleToggleStartup = async (item: StartupItem) => {
    setTogglingLabel(item.label);
    setFeedback(null);
    try {
      const msg = await toggleStartupItem(item.label, item.path, item.disabled);
      setFeedback({ ok: true, msg });
      await loadStartup();
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    } finally {
      setTogglingLabel(null);
    }
  };

  const handleKillPort = async (force: boolean) => {
    if (!killTarget) return;
    setKillBusy(true);
    setFeedback(null);
    try {
      const msg = await killPortProcess(killTarget.pid, force);
      setFeedback({ ok: true, msg });
      setKillTarget(null);
      await loadPorts();
    } catch (e) {
      setFeedback({ ok: false, msg: String(e) });
    } finally {
      setKillBusy(false);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ ok: true, msg: `${label} disalin ke clipboard.` });
    } catch (e) {
      setFeedback({ ok: false, msg: `Gagal menyalin: ${String(e)}` });
    }
  };

  const scopeCounts = useMemo(() => {
    return {
      all: startupItems.length,
      user: startupItems.filter((i) => i.scope === "user").length,
      global: startupItems.filter((i) => i.scope === "global").length,
      daemon: startupItems.filter((i) => i.scope === "daemon").length,
    };
  }, [startupItems]);

  const filteredStartup = useMemo(() => {
    const q = startupQuery.trim().toLowerCase();
    return startupItems.filter((item) => {
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.program.toLowerCase().includes(q) ||
        item.path.toLowerCase().includes(q)
      );
    });
  }, [startupItems, scopeFilter, startupQuery]);

  const filteredPorts = useMemo(() => {
    const q = portQuery.trim().toLowerCase();
    if (!q) return ports;
    return ports.filter(
      (p) =>
        String(p.port).includes(q) ||
        String(p.pid).includes(q) ||
        p.process.toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q),
    );
  }, [ports, portQuery]);

  const activeSysPayload = sysCache[sysCat] ?? null;
  const filteredSections = useMemo(() => {
    if (!activeSysPayload) return [];
    const q = sysQuery.trim().toLowerCase();
    if (!q) return activeSysPayload.sections;
    return activeSysPayload.sections
      .map((sec) => ({
        ...sec,
        rows: sec.rows.filter(
          ([k, v]) =>
            sec.title.toLowerCase().includes(q) ||
            k.toLowerCase().includes(q) ||
            v.toLowerCase().includes(q),
        ),
      }))
      .filter((sec) => sec.rows.length > 0);
  }, [activeSysPayload, sysQuery]);

  return (
    <div className="pad stack">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div>
          <h1>Tools</h1>
          <p className="muted small">
            Utilitas macOS, Startup Apps / LaunchAgents, Port Killer, dan Info Sistem.
          </p>
        </div>

        <div className="seg" role="tablist" aria-label="Sub-tab Tools">
          <button
            role="tab"
            aria-selected={subTab === "utilities"}
            className={subTab === "utilities" ? "on" : ""}
            onClick={() => switchSubTab("utilities")}
          >
            Utilitas
          </button>
          <button
            role="tab"
            aria-selected={subTab === "startup"}
            className={subTab === "startup" ? "on" : ""}
            onClick={() => switchSubTab("startup")}
          >
            Startup Apps
          </button>
          <button
            role="tab"
            aria-selected={subTab === "ports"}
            className={subTab === "ports" ? "on" : ""}
            onClick={() => switchSubTab("ports")}
          >
            Port Killer
          </button>
          <button
            role="tab"
            aria-selected={subTab === "sysinfo"}
            className={subTab === "sysinfo" ? "on" : ""}
            onClick={() => switchSubTab("sysinfo")}
          >
            Info Sistem
          </button>
        </div>
      </header>

      {feedback && (
        <div className={feedback.ok ? "banner-ok" : "err-banner"}>{feedback.msg}</div>
      )}

      {subTab === "utilities" && (
        <>
          <section className="tools-grid">
            <div className="card">
              <div className="row between gap">
                <span className="label">Mode Bersih Layar & Keyboard</span>
                <span className={`badge${trusted ? " live" : " dry"}`}>
                  {trusted ? "Kunci penuh siap" : "Akses terbatas"}
                </span>
              </div>
              <p className="small muted">
                Menutup seluruh layar dengan warna hitam pekat agar debu & noda terlihat jelas,
                serta mengunci input keyboard dan tombol media saat dilap. Tahan{" "}
                <strong>Esc</strong> selama 2 detik untuk keluar.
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
            <div className="row between">
              <span className="label">Perbaikan Cepat macOS</span>
              <button className="ghost" onClick={() => void refreshUtilities()}>
                Periksa ulang status
              </button>
            </div>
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
        </>
      )}

      {subTab === "startup" && (
        <section className="stack" style={{ gap: 10 }}>
          <div className="row between wrap gap">
            <div className="row gap wrap quick-pills">
              {(
                [
                  ["all", "Semua"],
                  ["user", "User"],
                  ["global", "Global"],
                  ["daemon", "Daemon"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  className={scopeFilter === id ? "pill on" : "pill"}
                  onClick={() => setScopeFilter(id)}
                >
                  {label} <span className="mono">{scopeCounts[id]}</span>
                </button>
              ))}
            </div>
            <div className="row gap">
              <input
                type="text"
                placeholder="Cari label atau program…"
                value={startupQuery}
                onChange={(e) => setStartupQuery(e.target.value)}
                style={{ width: 210 }}
              />
              <button disabled={startupBusy} onClick={() => void loadStartup()}>
                {startupBusy ? "Memuat…" : "Muat ulang"}
              </button>
            </div>
          </div>

          <div className="list">
            <div className="list-head startup-row">
              <span>Label & Program</span>
              <span>Lingkup</span>
              <span>Status</span>
              <span style={{ textAlign: "right" }}>Aksi</span>
            </div>
            {startupBusy && !startupLoaded ? (
              <div className="pad muted small">Memindai LaunchAgents & LaunchDaemons…</div>
            ) : filteredStartup.length === 0 ? (
              <div className="pad muted small">Tidak ada item startup yang cocok.</div>
            ) : (
              filteredStartup.map((item) => (
                <div className="startup-row startup-item" key={item.path}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row gap" style={{ gap: 6 }}>
                      <span className="mono small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {item.label}
                      </span>
                      {item.run_at_load && <span className="badge dry">RunAtLoad</span>}
                    </div>
                    <p
                      className="tiny muted mono"
                      title={item.program || item.path}
                      style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                    >
                      {item.program || item.path}
                    </p>
                  </div>
                  <span className="badge dry" style={{ justifySelf: "start" }}>
                    {item.scope === "user"
                      ? "User"
                      : item.scope === "global"
                        ? "Global"
                        : "Daemon"}
                  </span>
                  <span
                    className={`badge ${
                      item.disabled ? "fail" : item.running_pid ? "live" : "dry"
                    }`}
                    style={{ justifySelf: "start" }}
                  >
                    {item.disabled
                      ? "Nonaktif"
                      : item.running_pid
                        ? `Berjalan · ${item.running_pid}`
                        : "Siap"}
                  </span>
                  <div className="row gap end">
                    {item.scope === "user" ? (
                      <button
                        className={item.disabled ? "ghost" : "ghost danger"}
                        disabled={togglingLabel !== null}
                        onClick={() => void handleToggleStartup(item)}
                      >
                        {togglingLabel === item.label
                          ? "…"
                          : item.disabled
                            ? "Aktifkan"
                            : "Nonaktifkan"}
                      </button>
                    ) : (
                      <span className="tiny muted">Read-only</span>
                    )}
                    <button className="ghost" onClick={() => void reveal(item.path)}>
                      Finder
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
          <p className="tiny muted">
            Demi keamanan, toggle aktif/nonaktif langsung hanya diizinkan untuk{" "}
            <code>~/Library/LaunchAgents</code> milik pengguna tanpa hak admin.
          </p>
        </section>
      )}

      {subTab === "ports" && (
        <section className="stack" style={{ gap: 10 }}>
          <div className="row between wrap gap">
            <div className="row gap">
              <span className="badge live">{filteredPorts.length} port aktif</span>
              <span className="muted tiny">TCP LISTEN (`lsof`)</span>
            </div>
            <div className="row gap">
              <input
                type="text"
                placeholder="Cari port, proses, PID…"
                value={portQuery}
                onChange={(e) => setPortQuery(e.target.value)}
                style={{ width: 210 }}
              />
              <button disabled={portsBusy} onClick={() => void loadPorts()}>
                {portsBusy ? "Memindai…" : "Muat ulang"}
              </button>
            </div>
          </div>

          <div className="list">
            <div className="list-head port-row">
              <span>Port</span>
              <span>Proses & PID</span>
              <span>Alamat</span>
              <span>Versi IP</span>
              <span style={{ textAlign: "right" }}>Aksi</span>
            </div>
            {portsBusy && !portsLoaded ? (
              <div className="pad muted small">Memindai port TCP yang aktif…</div>
            ) : filteredPorts.length === 0 ? (
              <div className="pad muted small">Tidak ada port TCP aktif yang cocok.</div>
            ) : (
              filteredPorts.map((p) => (
                <div className="port-row port-item" key={`${p.port}-${p.pid}-${p.address}`}>
                  <span className="port-pill mono">:{p.port}</span>
                  <div style={{ minWidth: 0 }}>
                    <div
                      className="small"
                      style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                      title={p.process}
                    >
                      {p.process}
                    </div>
                    <div className="tiny muted mono">
                      PID {p.pid} · {p.user}
                    </div>
                  </div>
                  <span className="mono tiny muted">{p.address}</span>
                  <div className="row gap" style={{ gap: 4 }}>
                    {p.ip_versions.map((v) => (
                      <span className="badge dry" key={v}>
                        {v}
                      </span>
                    ))}
                  </div>
                  <div className="row end">
                    <button className="ghost danger" onClick={() => setKillTarget(p)}>
                      Hentikan
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {subTab === "sysinfo" && (
        <section className="sysinfo-layout">
          <aside className="sysinfo-rail">
            {SYSINFO_CATS.map((c) => (
              <button
                key={c.id}
                className={sysCat === c.id ? "nav on" : "nav"}
                onClick={() => setSysCat(c.id)}
              >
                <span>{c.label}</span>
              </button>
            ))}
          </aside>

          <div className="stack" style={{ gap: 10, minWidth: 0 }}>
            <div className="row between wrap gap">
              <input
                type="text"
                placeholder="Filter properti…"
                value={sysQuery}
                onChange={(e) => setSysQuery(e.target.value)}
                style={{ width: 220 }}
              />
              <div className="row gap wrap">
                <button
                  disabled={!activeSysPayload}
                  onClick={() =>
                    activeSysPayload &&
                    void handleCopyText(activeSysPayload.raw_text, "Teks info sistem")
                  }
                >
                  Salin Teks
                </button>
                <button
                  disabled={!activeSysPayload}
                  onClick={() =>
                    activeSysPayload &&
                    void handleCopyText(
                      JSON.stringify(activeSysPayload.sections, null, 2),
                      "JSON info sistem",
                    )
                  }
                >
                  Salin JSON
                </button>
                <button disabled={sysBusy} onClick={() => void loadSysInfo(sysCat)}>
                  {sysBusy ? "Memuat…" : "Muat ulang"}
                </button>
              </div>
            </div>

            {sysBusy && !activeSysPayload ? (
              <div className="card muted small">
                Mengambil data <code>system_profiler</code>…
              </div>
            ) : filteredSections.length === 0 ? (
              <div className="card muted small">Tidak ada informasi yang cocok.</div>
            ) : (
              filteredSections.map((sec, idx) => (
                <div className="list" key={`${sec.title}-${idx}`}>
                  <div className="list-head">{sec.title}</div>
                  <div className="sysinfo-table">
                    {sec.rows.map(([k, v], rIdx) => (
                      <div className="sysinfo-row" key={`${k}-${rIdx}`}>
                        <span className="muted small">{k}</span>
                        <span className="mono small sysinfo-val">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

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

      {killTarget && (
        <div className="overlay" onClick={() => !killBusy && setKillTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Hentikan proses di port :{killTarget.port}?</h2>
            <p className="small muted">
              Proses <strong>{killTarget.process}</strong> (PID{" "}
              <span className="mono">{killTarget.pid}</span>) sedang listening di{" "}
              <span className="mono">
                {killTarget.address}:{killTarget.port}
              </span>
              . Gunakan <code>SIGTERM</code> dulu untuk keluar dengan aman.
            </p>
            <div className="row gap end wrap">
              <button onClick={() => setKillTarget(null)} disabled={killBusy}>
                Batal
              </button>
              <button disabled={killBusy} onClick={() => void handleKillPort(false)}>
                {killBusy ? "Mengirim…" : "Hentikan (SIGTERM)"}
              </button>
              <button
                className="danger"
                disabled={killBusy}
                onClick={() => void handleKillPort(true)}
              >
                Paksa (SIGKILL)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
