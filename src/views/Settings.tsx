import { useCallback, useEffect, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import PtyTerminal from "../components/PtyTerminal";
import {
  applyTheme,
  getSavedTheme,
  getSavedTrayMetrics,
  runMo,
  saveTrayMetrics,
  type MoInfo,
  type ThemeMode,
  type TrayMetricsConfig,
} from "../lib/mo";

type Props = {
  active: boolean;
  moInfo: MoInfo | null;
  onRefreshMoInfo: () => void;
};

type UtilityTask = {
  id: string;
  label: string;
  args: string[];
  refreshTouchId?: boolean;
};

export default function Settings({ active, moInfo, onRefreshMoInfo }: Props) {
  const [theme, setTheme] = useState<ThemeMode>(getSavedTheme);
  const [trayCfg, setTrayCfg] = useState<TrayMetricsConfig>(getSavedTrayMetrics);
  const [touchIdStatus, setTouchIdStatus] = useState<string>("Memeriksa…");
  const [utilTask, setUtilTask] = useState<UtilityTask | null>(null);
  const [utilNonce, setUtilNonce] = useState(0);

  const loadTouchId = useCallback(async () => {
    try {
      const r = await runMo(["touchid", "status"]);
      const raw = `${r.stdout}\n${r.stderr}`.trim();
      const firstLine = raw.split("\n").map((l) => l.trim()).find(Boolean);
      setTouchIdStatus(firstLine || (r.code === 0 ? "Aktif" : "Tidak aktif"));
    } catch (e) {
      setTouchIdStatus(`Gagal memeriksa: ${String(e)}`);
    }
  }, []);

  useEffect(() => {
    if (active && moInfo?.available) {
      void loadTouchId();
    }
  }, [active, moInfo?.available, loadTouchId]);

  const changeTheme = (mode: ThemeMode) => {
    setTheme(mode);
    localStorage.setItem("mole:theme", mode);
    applyTheme(mode);
    void emit("theme:change", mode);
  };

  const updateTrayCfg = (patch: Partial<TrayMetricsConfig>) => {
    setTrayCfg((prev) => {
      const next = { ...prev, ...patch };
      void saveTrayMetrics(next);
      return next;
    });
  };

  const previewParts: string[] = [];
  if (trayCfg.cpu && trayCfg.cpu_temp) previewParts.push("CPU 12% 68°");
  else if (trayCfg.cpu) previewParts.push("CPU 12%");
  else if (trayCfg.cpu_temp) previewParts.push("CPU 68°C");
  if (trayCfg.gpu_temp) previewParts.push("GPU 64°C");
  if (trayCfg.ram) previewParts.push("RAM 48%");
  const trayPreview = previewParts.join(" · ");

  const openUtil = (task: UtilityTask) => {
    setUtilTask(task);
    setUtilNonce((n) => n + 1);
  };

  const isAppleSilicon = moInfo?.arch === "aarch64";

  return (
    <div className="pad stack">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div>
          <h1>Pengaturan</h1>
          <p className="muted small">Preferensi tampilan, menu bar, dan konfigurasi CLI Mole.</p>
        </div>
        <button onClick={onRefreshMoInfo}>Periksa ulang CLI</button>
      </header>

      <section className="settings-grid">
        <div className="card">
          <span className="label">Status CLI & Sistem</span>
          <div className="kv-list">
            <div className="row between small">
              <span className="muted">Status</span>
              <span style={{ color: moInfo?.available ? "var(--accent)" : "var(--danger)" }}>
                {moInfo ? (moInfo.available ? "Tersedia" : "Tidak ditemukan") : "Memeriksa…"}
              </span>
            </div>
            <div className="row between small">
              <span className="muted">Versi</span>
              <span className="mono">{moInfo?.version ?? "—"}</span>
            </div>
            <div className="row between small">
              <span className="muted">Arsitektur</span>
              <span className="mono">{moInfo?.arch ?? "—"}</span>
            </div>
            <div className="row between small gap">
              <span className="muted">Binary</span>
              <span className="mono tiny break" style={{ textAlign: "right" }}>
                {moInfo?.binary_path ?? "—"}
              </span>
            </div>
            <div className="row between small gap">
              <span className="muted">Touch ID sudo</span>
              <span className="tiny" style={{ textAlign: "right" }}>
                {touchIdStatus}
              </span>
            </div>
          </div>
          {moInfo && !moInfo.available && (
            <p className="err tiny">
              Pastikan CLI <code>mo</code> tersedia di <code>~/.local/bin/mo</code> atau{" "}
              <code>~/Projects/mole/mole</code>.
            </p>
          )}
        </div>

        <div className="card">
          <span className="label">Preferensi Aplikasi</span>
          <div className="row between gap">
            <div>
              <div className="small">Tema tampilan</div>
              <div className="muted tiny">Berlaku untuk jendela utama dan panel HUD.</div>
            </div>
            <div className="seg">
              {(
                [
                  ["dark", "Gelap"],
                  ["light", "Terang"],
                  ["system", "Sistem"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  className={theme === id ? "on" : ""}
                  onClick={() => changeTheme(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="row between gap" style={{ marginTop: 6 }}>
            <div>
              <div className="small">Tampilkan metrik di Menu Bar</div>
              <div className="muted tiny">
                Tampilkan CPU, RAM, dan suhu CPU/GPU di samping ikon tray.
              </div>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={trayCfg.enabled}
                onChange={(e) => updateTrayCfg({ enabled: e.target.checked })}
              />
              <span className="slider" />
            </label>
          </div>

          <div className="stack" style={{ gap: 6, marginTop: 2 }}>
            <div className="row gap wrap quick-pills">
              {(
                [
                  ["cpu", "CPU %"],
                  ["ram", "RAM %"],
                  ["cpu_temp", "Suhu CPU"],
                  ["gpu_temp", "Suhu GPU"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  className={trayCfg.enabled && trayCfg[key] ? "pill on" : "pill"}
                  disabled={!trayCfg.enabled}
                  onClick={() => updateTrayCfg({ [key]: !trayCfg[key] })}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="muted tiny mono">
              Pratinjau: {trayCfg.enabled && trayPreview ? trayPreview : "hanya ikon"}
            </span>
          </div>
        </div>
      </section>

      <section className="card stack" style={{ gap: 10 }}>
        <div>
          <span className="label">Utilitas & Konfigurasi Mole</span>
          <p className="muted tiny">
            Alat interaktif dari CLI <code>mo</code> langsung di dalam panel terminal di bawah.
          </p>
        </div>

        <div className="util-grid">
          <button
            onClick={() =>
              openUtil({
                id: "clean-wl",
                label: "Whitelist Clean",
                args: ["clean", "--whitelist"],
              })
            }
          >
            Whitelist Clean
          </button>
          <button
            onClick={() =>
              openUtil({
                id: "opt-wl",
                label: "Whitelist Optimize",
                args: ["optimize", "--whitelist"],
              })
            }
          >
            Whitelist Optimize
          </button>
          <button
            onClick={() =>
              openUtil({
                id: "purge-paths",
                label: "Folder Scan Purge",
                args: ["purge", "--paths"],
              })
            }
          >
            Folder Scan Purge
          </button>
          <button
            onClick={() =>
              openUtil({
                id: "touchid",
                label: "Atur Touch ID sudo",
                args: ["touchid"],
                refreshTouchId: true,
              })
            }
          >
            Atur Touch ID sudo
          </button>
          <button
            disabled={!isAppleSilicon}
            title={isAppleSilicon ? "Hapus kode Intel dari universal app" : "Khusus Apple Silicon"}
            onClick={() =>
              openUtil({
                id: "slim-dry",
                label: "Slim Universal Apps (Preview)",
                args: ["slim", "--dry-run"],
              })
            }
          >
            {isAppleSilicon ? "Slim Apps (Preview)" : "Slim Apps (Khusus Apple Silicon)"}
          </button>
          {isAppleSilicon && (
            <button
              className="danger"
              onClick={() =>
                openUtil({
                  id: "slim-run",
                  label: "Slim Universal Apps (Jalankan)",
                  args: ["slim"],
                })
              }
            >
              Slim Apps (Jalankan)
            </button>
          )}
        </div>

        {utilTask && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="row between">
              <span className="small">
                <strong>{utilTask.label}</strong>{" "}
                <span className="mono tiny muted">mo {utilTask.args.join(" ")}</span>
              </span>
              <button className="ghost" onClick={() => setUtilTask(null)}>
                Tutup
              </button>
            </div>
            <div className="term-wrap" style={{ minHeight: 260, height: 300 }}>
              <PtyTerminal
                key={`${utilTask.id}-${utilNonce}`}
                sessionKey={`settings-${utilTask.id}-${utilNonce}`}
                args={utilTask.args}
                autoFocus
                onExit={() => {
                  if (utilTask.refreshTouchId) void loadTouchId();
                }}
              />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
