import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  applyTheme,
  controlFan,
  detectFanPreset,
  fanTargetPercent,
  fetchCaffeinateStatus,
  fetchFans,
  fetchHistory,
  fetchStatus,
  fetchTemps,
  formatBytes,
  getSavedTheme,
  pickNetwork,
  startCaffeinate,
  startScreenClean,
  stopCaffeinate,
  summarizeHistory,
  tempTone,
  type CaffeinateStatus,
  type FanInfo,
  type HistoryPayload,
  type StatusPayload,
  type TempsPayload,
  type ThemeMode,
} from "../lib/mo";

const clamp = (v?: number) => (typeof v === "number" ? Math.max(0, Math.min(100, v)) : 0);

function Mini({
  label,
  value,
  sub,
  tone,
  bar,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
  bar?: number;
}) {
  return (
    <div className="hud-cell">
      <div className="row between">
        <span className="hud-label">{label}</span>
      </div>
      <div className="hud-val" style={{ color: tone }}>
        {value}
      </div>
      {bar !== undefined && (
        <div className="bar">
          <div className="bar-fill" style={{ width: `${clamp(bar)}%`, background: tone }} />
        </div>
      )}
      {sub && <div className="hud-sub">{sub}</div>}
    </div>
  );
}

export default function Hud() {
  const [visible, setVisible] = useState(false);
  const [data, setData] = useState<StatusPayload | null>(null);
  const [hist, setHist] = useState<HistoryPayload | null>(null);
  const [fans, setFans] = useState<FanInfo[]>([]);
  const [temps, setTemps] = useState<TempsPayload | null>(null);
  const [fanBusy, setFanBusy] = useState(false);
  const [fanPct, setFanPct] = useState(50);
  const [sliderDirty, setSliderDirty] = useState(false);
  const [fanMsg, setFanMsg] = useState<string | null>(null);
  const [fanErr, setFanErr] = useState<string | null>(null);
  const [caf, setCaf] = useState<CaffeinateStatus>({
    active: false,
    expires_at_ms: null,
    label: null,
  });

  const load = useCallback(async (includeHistory = false) => {
    const tasks: Promise<unknown>[] = [
      fetchStatus()
        .then((s) => setData(s))
        .catch(() => {}),
      fetchFans()
        .then((list) => {
          setFans(list);
          setFanErr(null);
          if (list.length > 0 && !sliderDirty) {
            setFanPct(fanTargetPercent(list[0]));
          }
        })
        .catch((e) => {
          setFans([]);
          setFanErr(String(e));
        }),
      fetchTemps()
        .then((t) => setTemps(t))
        .catch(() => setTemps(null)),
    ];
    if (includeHistory) {
      tasks.push(
        fetchHistory()
          .then((h) => setHist(h))
          .catch(() => {}),
        fetchCaffeinateStatus()
          .then((c) => setCaf(c))
          .catch(() => {}),
      );
    }
    await Promise.all(tasks);
  }, [sliderDirty]);

  const setFan = async (mode: "auto" | "cool" | "max" | "percent", pct?: number) => {
    setFanBusy(true);
    setFanMsg(
      mode === "auto"
        ? "Mengembalikan otomatis…"
        : mode === "percent"
          ? `Menyetel kipas ke ${pct}%…`
          : `Menyetel kipas ke ${mode}…`,
    );
    try {
      await controlFan(mode, pct);
      setSliderDirty(false);
      setFanMsg("Tersimpan.");
      await load(false);
      setTimeout(() => setFanMsg((m) => (m === "Tersimpan." ? null : m)), 2000);
    } catch (e) {
      setFanMsg(String(e));
    } finally {
      setFanBusy(false);
    }
  };

  useEffect(() => {
    applyTheme(getSavedTheme());
    const unTheme = listen<ThemeMode>("theme:change", (e) => {
      applyTheme(e.payload);
    });
    const unVis = listen<boolean>("hud:visible", (e) => {
      setVisible(e.payload);
      if (e.payload) void load(true);
    });
    const unRef = listen("hud:refresh", () => {
      setVisible(true);
      void load(true);
    });
    const unCaf = listen<CaffeinateStatus>("caffeinate:change", (e) => {
      setCaf(e.payload);
    });
    return () => {
      void unTheme.then((f) => f());
      void unVis.then((f) => f());
      void unRef.then((f) => f());
      void unCaf.then((f) => f());
    };
  }, [load]);

  useEffect(() => {
    if (!visible) return;
    const t = setInterval(() => void load(false), 2000);
    return () => clearInterval(t);
  }, [visible, load]);

  if (!data) {
    return (
      <div className="hud">
        <div className="hud-sub" style={{ padding: 16 }}>
          Memuat…
        </div>
      </div>
    );
  }

  const mem = data.memory;
  const root = data.disks?.find((d) => d.mount === "/");
  const bat = data.batteries?.[0];
  const therm = data.thermal;
  const gpu = data.gpu?.find((g) => g.usage >= 0);
  const net = pickNetwork(data.network);
  const procs = (data.top_processes ?? []).slice(0, 5);
  const summary = summarizeHistory(hist);
  const preset = detectFanPreset(fans[0]);

  return (
    <div className="hud">
      <div className="hud-head">
        <div>
          <div className="hud-score">
            <span className="hud-score-num">{data.health_score}</span>
            <span className="hud-score-msg">{data.health_score_msg}</span>
          </div>
          <div className="hud-sub">
            {data.hardware.cpu_model.replace(/\s*CPU\s*/i, " ")} · {data.hardware.total_ram}
          </div>
        </div>
        <div className="hud-sub" style={{ textAlign: "right" }}>
          {data.hardware.os_version}
          <br />
          up {data.uptime}
        </div>
      </div>

      <div className="hud-grid">
        <Mini
          label="CPU"
          value={`${data.cpu.usage.toFixed(0)}%`}
          sub={`${data.procs} proses`}
          tone="var(--accent)"
          bar={data.cpu.usage}
        />
        <Mini
          label="GPU"
          value={gpu ? `${gpu.usage.toFixed(0)}%` : "—"}
          sub={gpu ? "aktif" : data.gpu?.[0]?.note ?? "tidak terbaca"}
          tone="var(--warn)"
          bar={gpu?.usage}
        />
        <Mini
          label="Memori"
          value={`${clamp(mem?.used_percent).toFixed(0)}%`}
          sub={`${formatBytes(mem?.used ?? 0)} / ${formatBytes(mem?.total ?? 0)} · ${mem?.pressure ?? "—"}`}
          tone="var(--warn)"
          bar={mem?.used_percent}
        />
        <Mini
          label="Ruang bebas"
          value={root ? formatBytes(root.total - root.used) : "—"}
          sub={root ? `${formatBytes(root.total)} · ${root.used_percent.toFixed(0)}% terpakai` : ""}
          tone="var(--accent)"
          bar={root?.used_percent}
        />
      </div>

      <div className="hud-grid">
        <div className="hud-cell">
          <span className="hud-label">Jaringan {net.primaryIp ? `· ${net.primaryIp}` : ""}</span>
          <div className="hud-row">
            <span className="hud-kv">↓ {net.rx.toFixed(2)} MB/s</span>
            <span className="hud-kv">↑ {net.tx.toFixed(2)} MB/s</span>
          </div>
        </div>
        <div className="hud-cell">
          <span className="hud-label">Suhu</span>
          <div className="hud-row">
            <span className="hud-kv" style={{ color: tempTone(temps?.cpu_temp) }}>
              CPU {temps?.cpu_temp != null ? `${temps.cpu_temp.toFixed(1)}°C` : "—"}
            </span>
            <span className="hud-kv" style={{ color: tempTone(temps?.gpu_temp) }}>
              GPU {temps?.gpu_temp != null ? `${temps.gpu_temp.toFixed(1)}°C` : "—"}
            </span>
          </div>
        </div>
      </div>

      <div className="hud-cell">
        <div className="row between">
          <span className="hud-label">
            Kipas{fans.length > 0 ? ` · ${fans[0].mode === 1 ? "manual" : "otomatis"}` : ""}
          </span>
          {fans.length > 0 && (
            <span className="hud-kv">
              {fans.map((f) => `${f.actual}`).join(" / ")} RPM
            </span>
          )}
        </div>
        {fans.length > 0 ? (
          <>
            <div className="hud-fanbtns">
              {(["auto", "cool", "max"] as const).map((m) => (
                <button
                  key={m}
                  disabled={fanBusy}
                  className={preset === m ? "on" : ""}
                  onClick={() => void setFan(m)}
                >
                  {m === "auto" ? "Auto" : m === "cool" ? "Cool" : "Max"}
                </button>
              ))}
            </div>
            <div className="row gap" style={{ alignItems: "center" }}>
              <input
                type="range"
                min={0}
                max={100}
                value={fanPct}
                className="fan-slider grow"
                onChange={(e) => {
                  setSliderDirty(true);
                  setFanPct(Number(e.target.value));
                }}
              />
              <span className="hud-kv" style={{ width: 28, textAlign: "right" }}>
                {fanPct}%
              </span>
              <button
                className="hud-setbtn"
                disabled={fanBusy}
                onClick={() => void setFan("percent", fanPct)}
              >
                Set
              </button>
            </div>
            {fanMsg && <div className="hud-sub">{fanMsg}</div>}
          </>
        ) : (
          <div className="hud-sub">{fanErr ? `error: ${fanErr}` : "tidak terdeteksi"}</div>
        )}
      </div>

      {bat && (
        <div className="hud-cell">
          <div className="row between">
            <span className="hud-label">
              Baterai · {bat.cycle_count} siklus · {bat.health}
            </span>
            <span className="hud-kv">{bat.percent}%</span>
          </div>
          <div className="bar">
            <div
              className="bar-fill"
              style={{ width: `${bat.percent}%`, background: "var(--accent)" }}
            />
          </div>
          <div className="hud-sub">
            {bat.status}
            {therm
              ? ` · ${therm.battery_temp.toFixed(1)}°C · ${therm.system_power.toFixed(0)} W`
              : ""}
          </div>
        </div>
      )}

      <div className="hud-procs">
        <div className="hud-label" style={{ marginBottom: 2 }}>
          Proses teratas
        </div>
        {procs.map((p) => (
          <div className="hud-proc" key={p.pid}>
            <span className="hud-proc-name">{p.name}</span>
            <span className="hud-kv">{formatBytes(p.memory_bytes)}</span>
            <span className="hud-kv">{p.cpu.toFixed(1)}%</span>
          </div>
        ))}
      </div>

      <div className="hud-stats">
        <div>
          <div className="hud-stat">
            {summary.cleanedBytes > 0 ? formatBytes(summary.cleanedBytes) : "0 B"}
          </div>
          <div className="hud-sub">Dibersihkan</div>
        </div>
        <div>
          <div className="hud-stat">{summary.uninstalledCount}</div>
          <div className="hud-sub">Dihapus</div>
        </div>
        <div>
          <div className="hud-stat">{summary.optimizedCount}</div>
          <div className="hud-sub">Dioptimasi</div>
        </div>
      </div>

      <div className="hud-quick">
        <button onClick={() => void startScreenClean()}>Bersih Layar</button>
        <button
          className={caf.active ? "on" : ""}
          onClick={() => void (caf.active ? stopCaffeinate() : startCaffeinate())}
        >
          {caf.active ? "Anti-Tidur: ON" : "Anti-Tidur"}
        </button>
      </div>

      <div className="hud-actions">
        <button onClick={() => void invoke("show_main_tab", { tab: "clean" })}>Bersihkan</button>
        <button onClick={() => void invoke("show_main_tab", { tab: "status" })}>Buka</button>
      </div>
    </div>
  );
}
