import { useCallback, useEffect, useState } from "react";
import {
  controlFan,
  detectFanPreset,
  fanTargetPercent,
  fetchFans,
  fetchStatus,
  fetchTemps,
  formatBytes,
  pickNetwork,
  tempTone,
  type FanInfo,
  type StatusPayload,
  type TempsPayload,
} from "../lib/mo";

const clamp = (v?: number) => (typeof v === "number" ? Math.max(0, Math.min(100, v)) : 0);
const MAX_POINTS = 30;

function pushSample(prev: number[], next: number): number[] {
  const arr = [...prev, Number.isFinite(next) ? next : 0];
  return arr.length > MAX_POINTS ? arr.slice(arr.length - MAX_POINTS) : arr;
}

function Bar({ value, tone }: { value: number; tone: string }) {
  return (
    <div className="bar">
      <div className="bar-fill" style={{ width: `${clamp(value)}%`, background: tone }} />
    </div>
  );
}

function Sparkline({
  data,
  max,
  color,
  secondary,
  secondaryColor,
}: {
  data: number[];
  max?: number;
  color: string;
  secondary?: number[];
  secondaryColor?: string;
}) {
  const width = 200;
  const height = 28;
  const pad = 2;
  const all = secondary ? [...data, ...secondary] : data;
  const peak = Math.max(max ?? 0, ...all, 0.01);

  const toPoints = (series: number[]) => {
    if (series.length === 0) return "";
    if (series.length === 1) {
      const y = height - pad - (series[0] / peak) * (height - pad * 2);
      return `0,${y} ${width},${y}`;
    }
    return series
      .map((v, i) => {
        const x = (i / (series.length - 1)) * width;
        const y = height - pad - (Math.max(0, v) / peak) * (height - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  };

  return (
    <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      {data.length > 0 && (
        <polyline fill="none" stroke={color} strokeWidth="1.6" points={toPoints(data)} />
      )}
      {secondary && secondary.length > 0 && secondaryColor && (
        <polyline
          fill="none"
          stroke={secondaryColor}
          strokeWidth="1.4"
          strokeDasharray="3 2"
          points={toPoints(secondary)}
        />
      )}
    </svg>
  );
}

type Props = {
  active: boolean;
};

export default function Dashboard({ active }: Props) {
  const [data, setData] = useState<StatusPayload | null>(null);
  const [temps, setTemps] = useState<TempsPayload | null>(null);
  const [fans, setFans] = useState<FanInfo[]>([]);
  const [cpuHist, setCpuHist] = useState<number[]>([]);
  const [rxHist, setRxHist] = useState<number[]>([]);
  const [txHist, setTxHist] = useState<number[]>([]);
  const [fanBusy, setFanBusy] = useState(false);
  const [fanPct, setFanPct] = useState(50);
  const [sliderDirty, setSliderDirty] = useState(false);
  const [fanMsg, setFanMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [statusRes, tempRes, fanRes] = await Promise.allSettled([
      fetchStatus(),
      fetchTemps(),
      fetchFans(),
    ]);

    if (statusRes.status === "fulfilled") {
      const s = statusRes.value;
      setData(s);
      setErr(null);
      const net = pickNetwork(s.network);
      setCpuHist((prev) => pushSample(prev, s.cpu.usage));
      setRxHist((prev) => pushSample(prev, net.rx));
      setTxHist((prev) => pushSample(prev, net.tx));
    } else {
      setErr(String(statusRes.reason));
    }

    if (tempRes.status === "fulfilled") {
      setTemps(tempRes.value);
    } else {
      setTemps(null);
    }

    if (fanRes.status === "fulfilled") {
      setFans(fanRes.value);
      if (fanRes.value.length > 0 && !sliderDirty) {
        setFanPct(fanTargetPercent(fanRes.value[0]));
      }
    } else {
      setFans([]);
    }
  }, [sliderDirty]);

  useEffect(() => {
    if (!active) return;
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [active, load]);

  const setFan = async (mode: "auto" | "cool" | "max" | "percent", pct?: number) => {
    setFanBusy(true);
    setFanMsg(
      mode === "auto"
        ? "Mengembalikan kontrol otomatis…"
        : mode === "percent"
          ? `Menyetel kipas ke ${pct}%…`
          : `Menyetel kipas ke ${mode}…`,
    );
    try {
      await controlFan(mode, pct);
      setSliderDirty(false);
      setFanMsg("Tersimpan.");
      await load();
      setTimeout(() => setFanMsg((m) => (m === "Tersimpan." ? null : m)), 2500);
    } catch (e) {
      setFanMsg(String(e));
    } finally {
      setFanBusy(false);
    }
  };

  if (err && !data) return <div className="pad err">{err}</div>;
  if (!data) return <div className="pad muted">Mengumpulkan metrik…</div>;

  const mem = data.memory;
  const root = data.disks?.find((d) => d.mount === "/") ?? data.disks?.[0];
  const bat = data.batteries?.[0];
  const therm = data.thermal;
  const net = pickNetwork(data.network);
  const procs = (data.top_processes ?? []).slice(0, 8);
  const preset = detectFanPreset(fans[0]);
  const scoreColor =
    data.health_score >= 85
      ? "var(--accent)"
      : data.health_score >= 60
        ? "var(--warn)"
        : "var(--danger)";

  return (
    <div className="pad stack">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div>
          <h1>Status</h1>
          <p className="muted small">
            {data.hardware.model} · {data.hardware.cpu_model} · {data.hardware.total_ram} ·{" "}
            {data.hardware.os_version}
            {data.hardware.refresh_rate ? ` · ${data.hardware.refresh_rate}` : ""}
          </p>
        </div>
        <div className="score">
          <span className="score-num" style={{ color: scoreColor }}>
            {data.health_score}
          </span>
          <span className="muted small">{data.health_score_msg}</span>
        </div>
      </header>

      {err && <div className="err">{err}</div>}

      <section className="grid">
        <div className="card">
          <div className="row between">
            <span className="label">CPU</span>
            <span className="mono">{data.cpu.usage.toFixed(0)}%</span>
          </div>
          <Bar value={data.cpu.usage} tone="var(--accent)" />
          <Sparkline data={cpuHist} max={100} color="var(--accent)" />
          <p className="muted tiny">
            {data.procs} proses · uptime {data.uptime}
            {data.cpu.load1 != null
              ? ` · load ${data.cpu.load1.toFixed(2)} / ${data.cpu.load5?.toFixed(2) ?? "—"} / ${data.cpu.load15?.toFixed(2) ?? "—"}`
              : ""}
          </p>
          {data.cpu.per_core && data.cpu.per_core.length > 0 && (
            <div className="core-grid" title="Beban per thread/core">
              {data.cpu.per_core.map((v, idx) => (
                <div className="core-bar" key={idx}>
                  <div
                    className="core-fill"
                    style={{
                      height: `${clamp(v)}%`,
                      background: v >= 80 ? "var(--danger)" : v >= 50 ? "var(--warn)" : "var(--accent)",
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="row between">
            <span className="label">Memori</span>
            <span className="mono">{clamp(mem?.used_percent).toFixed(0)}%</span>
          </div>
          <Bar value={mem?.used_percent ?? 0} tone="var(--warn)" />
          <p className="muted small">
            {formatBytes(mem?.used ?? 0)} / {formatBytes(mem?.total ?? 0)} · tekanan{" "}
            {mem?.pressure ?? "—"}
          </p>
          <p className="muted tiny">
            Cache {formatBytes(mem?.cached ?? 0)}
            {mem?.swap_total
              ? ` · Swap ${formatBytes(mem.swap_used ?? 0)} / ${formatBytes(mem.swap_total)}`
              : ""}
          </p>
        </div>

        {root && (
          <div className="card">
            <div className="row between">
              <span className="label">Disk {root.mount}</span>
              <span className="mono">{root.used_percent.toFixed(0)}%</span>
            </div>
            <Bar value={root.used_percent} tone="var(--danger)" />
            <p className="muted small">
              {formatBytes(root.total - root.used)} bebas dari {formatBytes(root.total)}
            </p>
            <p className="muted tiny">
              {root.smart_status ? `SMART ${root.smart_status}` : root.fstype}
              {root.purgeable ? ` · Purgeable ${formatBytes(root.purgeable)}` : ""}
              {typeof data.trash_size === "number" ? ` · Sampah ${formatBytes(data.trash_size)}` : ""}
            </p>
            {data.disk_io && (
              <p className="muted tiny mono">
                I/O R {data.disk_io.read_rate.toFixed(1)} MB/s · W {data.disk_io.write_rate.toFixed(1)} MB/s
              </p>
            )}
          </div>
        )}

        <div className="card">
          <div className="row between">
            <span className="label">Jaringan</span>
            <span className="mono tiny muted">{net.iface ?? "—"}</span>
          </div>
          <div className="row between mono small">
            <span style={{ color: "var(--accent)" }}>↓ {net.rx.toFixed(2)} MB/s</span>
            <span style={{ color: "var(--warn)" }}>↑ {net.tx.toFixed(2)} MB/s</span>
          </div>
          <Sparkline
            data={rxHist}
            color="var(--accent)"
            secondary={txHist}
            secondaryColor="var(--warn)"
          />
          <p className="muted tiny mono">{net.primaryIp || "Tidak ada IP aktif"}</p>
        </div>

        {bat && (
          <div className="card">
            <div className="row between">
              <span className="label">Baterai</span>
              <span className="mono">{bat.percent}%</span>
            </div>
            <Bar value={bat.percent} tone="var(--accent)" />
            <p className="muted small">
              {bat.status} · kesehatan {bat.health} · {bat.cycle_count} siklus
            </p>
            {bat.capacity != null && (
              <p className="muted tiny">Kapasitas maks {bat.capacity}%</p>
            )}
          </div>
        )}

        {(therm || temps) && (
          <div className="card">
            <div className="row between">
              <span className="label">Termal & Daya</span>
              {therm && <span className="mono small">{therm.battery_temp.toFixed(1)}°C</span>}
            </div>
            <div className="row between mono small">
              <span style={{ color: tempTone(temps?.cpu_temp) }}>
                CPU {temps?.cpu_temp != null ? `${temps.cpu_temp.toFixed(1)}°C` : "—"}
              </span>
              <span style={{ color: tempTone(temps?.gpu_temp) }}>
                GPU {temps?.gpu_temp != null ? `${temps.gpu_temp.toFixed(1)}°C` : "—"}
              </span>
            </div>
            {therm && (
              <p className="muted tiny">
                Daya sistem {therm.system_power.toFixed(1)} W · adaptor{" "}
                {therm.adapter_power.toFixed(0)} W
              </p>
            )}
          </div>
        )}
      </section>

      {fans.length > 0 && (
        <section className="card">
          <div className="row between wrap gap">
            <div>
              <span className="label">
                Kontrol Kipas · {fans[0].mode === 1 ? "manual" : "otomatis"}
              </span>
              <p className="muted tiny mono">
                {fans
                  .map((f) => `Fan ${f.id}: ${f.actual} / target ${f.target} RPM (${f.min}–${f.max})`)
                  .join("  ·  ")}
              </p>
            </div>
            <div className="seg">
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
          </div>
          <div className="row gap">
            <span className="muted tiny" style={{ minWidth: 52 }}>
              Kustom
            </span>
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
            <span className="mono small" style={{ width: 38, textAlign: "right" }}>
              {fanPct}%
            </span>
            <button disabled={fanBusy} onClick={() => void setFan("percent", fanPct)}>
              Terapkan
            </button>
          </div>
          {fanMsg && <p className="muted tiny">{fanMsg}</p>}
        </section>
      )}

      {procs.length > 0 && (
        <section className="list">
          <div className="list-head row between">
            <span>Proses teratas</span>
            <span>{procs.length} ditampilkan</span>
          </div>
          {procs.map((p) => (
            <div className="proc-row" key={p.pid}>
              <div className="proc-name" title={p.name}>
                <span>{p.name}</span>
                <span className="muted tiny mono"> #{p.pid}</span>
              </div>
              <span className="mono small muted" style={{ textAlign: "right" }}>
                {formatBytes(p.memory_bytes)}
              </span>
              <div className="proc-cpu">
                <div className="bar">
                  <div
                    className="bar-fill"
                    style={{
                      width: `${clamp(p.cpu)}%`,
                      background: p.cpu >= 60 ? "var(--danger)" : p.cpu >= 25 ? "var(--warn)" : "var(--accent)",
                    }}
                  />
                </div>
                <span className="mono small">{p.cpu.toFixed(1)}%</span>
              </div>
            </div>
          ))}
        </section>
      )}

      {data.disks && data.disks.length > 1 && (
        <section className="stack">
          <span className="label">Volume lain</span>
          <div className="grid">
            {data.disks
              .filter((d) => d.mount !== root?.mount)
              .map((d) => (
                <div className="card" key={d.mount}>
                  <div className="row between">
                    <span className="mono small">{d.mount}</span>
                    <span className="mono small">{d.used_percent.toFixed(1)}%</span>
                  </div>
                  <Bar value={d.used_percent} tone="var(--warn)" />
                  <p className="muted tiny">
                    {formatBytes(d.total - d.used)} bebas · {d.fstype}
                    {d.external ? " · eksternal" : ""}
                    {d.smart_status ? ` · SMART ${d.smart_status}` : ""}
                  </p>
                </div>
              ))}
          </div>
        </section>
      )}

      <p className="muted tiny">
        Diperbarui {new Date(data.collected_at).toLocaleTimeString()} · {data.host}
      </p>
    </div>
  );
}
