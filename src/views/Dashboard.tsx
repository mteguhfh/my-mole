import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  controlFan,
  detectFanPreset,
  fanTargetPercent,
  fetchLiveMetrics,
  fetchStatus,
  formatBytes,
  formatGpuName,
  formatGpuNote,
  formatMemBytes,
  pickNetwork,
  tempTone,
  type FanInfo,
  type GpuLiveMetric,
  type LiveMetrics,
  type LiveProcess,
  type StatusPayload,
  type TempSensor,
} from "../lib/mo";
import { LedBar, MiniSparkBox, OscilloscopeChart } from "../components/TelemetryCharts";

type ViewMode = "summary" | "performance";
type PerfKey = "cpu" | "memory" | "disk" | "network" | "energy" | "thermals" | `gpu-${number}`;

type MergedGpu = {
  key: `gpu-${number}`;
  index: number;
  name: string;
  note?: string;
  usage: number | null;
  temp: number | null;
  vramUsed: number | null;
  vramTotal: number | null;
  coreClockMhz: number | null;
  memClockMhz: number | null;
  powerW: number | null;
  ioClass?: string;
  histKey: string;
};

type TelemetryHistory = {
  cpu: number[];
  perCore: number[][];
  memGb: number[];
  diskRead: number[];
  diskWrite: number[];
  rx: number[];
  tx: number[];
  cpuTemp: number[];
  gpuTemp: number[];
  power: number[];
  gpu: Record<string, number[]>;
  sensors: Record<string, number[]>;
};

const EMPTY_HISTORY: TelemetryHistory = {
  cpu: [],
  perCore: [],
  memGb: [],
  diskRead: [],
  diskWrite: [],
  rx: [],
  tx: [],
  cpuTemp: [],
  gpuTemp: [],
  power: [],
  gpu: {},
  sensors: {},
};

const MAX_POINTS = 45;
const POLL_MS = 2500;
const MODE_STORAGE_KEY = "mole:statusViewMode";

const clamp = (v?: number | null) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;

function pushSample(prev: number[], next: number): number[] {
  const safe = Number.isFinite(next) ? next : 0;
  const arr = [...prev, safe];
  return arr.length > MAX_POINTS ? arr.slice(arr.length - MAX_POINTS) : arr;
}

function gpuVendor(text: string): "intel" | "amd" | "apple" | "nvidia" | "other" {
  const lower = text.toLowerCase();
  if (lower.includes("intel")) return "intel";
  if (lower.includes("amd") || lower.includes("radeon") || lower.includes("navi")) return "amd";
  if (lower.includes("apple") || lower.includes("agx")) return "apple";
  if (lower.includes("nvidia")) return "nvidia";
  return "other";
}

function mergeGpus(statusGpus?: StatusPayload["gpu"], liveGpus?: GpuLiveMetric[]): MergedGpu[] {
  const liveList = liveGpus ?? [];
  const statusList = statusGpus ?? [];
  const usedStatus = new Set<number>();

  if (liveList.length > 0) {
    return liveList.map((lg, idx) => {
      const lv = gpuVendor(`${lg.name} ${lg.io_class}`);
      let matchIdx = statusList.findIndex(
        (sg, si) => !usedStatus.has(si) && gpuVendor(sg.name) === lv && lv !== "other",
      );
      if (matchIdx === -1 && statusList.length === liveList.length && !usedStatus.has(idx)) {
        matchIdx = idx;
      }
      const sg = matchIdx >= 0 ? statusList[matchIdx] : undefined;
      if (matchIdx >= 0) usedStatus.add(matchIdx);
      const displayName = sg?.name ? formatGpuName(sg.name) : formatGpuName(lg.name || lg.io_class);
      return {
        key: `gpu-${idx}`,
        index: idx,
        name: displayName,
        note: sg?.note,
        usage: lg.usage ?? (sg && sg.usage >= 0 ? sg.usage : null),
        temp: lg.temp ?? null,
        vramUsed: lg.vram_used ?? null,
        vramTotal: lg.vram_total ?? null,
        coreClockMhz: lg.core_clock_mhz ?? null,
        memClockMhz: lg.mem_clock_mhz ?? null,
        powerW: lg.power_w ?? null,
        ioClass: lg.io_class,
        histKey: lg.id || lg.io_class || `gpu-${idx}`,
      };
    });
  }

  return statusList.map((sg, idx) => ({
    key: `gpu-${idx}`,
    index: idx,
    name: formatGpuName(sg.name),
    note: sg.note,
    usage: sg.usage >= 0 ? sg.usage : null,
    temp: null,
    vramUsed: null,
    vramTotal: null,
    coreClockMhz: null,
    memClockMhz: null,
    powerW: null,
    histKey: `status-gpu-${idx}`,
  }));
}

function getSavedViewMode(): ViewMode {
  try {
    return localStorage.getItem(MODE_STORAGE_KEY) === "performance" ? "performance" : "summary";
  } catch {
    return "summary";
  }
}

function formatRate(mbs: number): string {
  if (!Number.isFinite(mbs) || mbs <= 0) return "0 KB/s";
  if (mbs < 1) return `${(mbs * 1000).toFixed(0)} KB/s`;
  return `${mbs.toFixed(2)} MB/s`;
}

function thermalPressureInfo(temp: number | null | undefined): {
  label: string;
  tone: string;
  pct: number;
} {
  if (temp == null || !Number.isFinite(temp) || temp <= 0) {
    return { label: "Tidak diketahui", tone: "var(--muted)", pct: 0 };
  }
  const pct = Math.max(0, Math.min(100, (temp / 110) * 100));
  if (temp >= 85) return { label: "Tinggi", tone: "var(--coral)", pct };
  if (temp >= 70) return { label: "Hangat", tone: "var(--amber)", pct };
  return { label: "Normal", tone: "var(--emerald)", pct };
}

function formatGbAxis(values: number[], fallbackTotal: number): [string, string, string] {
  if (values.length === 0) {
    return [`${fallbackTotal.toFixed(0)} GB`, `${(fallbackTotal / 2).toFixed(0)} GB`, "0 GB"];
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const pad = span > 0.001 ? span * 0.22 : Math.max(Math.abs(max) * 0.12, 0.4);
  const lo = Math.max(0, min - pad);
  const hi = Math.max(lo + 0.5, max + pad);
  const mid = (lo + hi) / 2;
  return [`${hi.toFixed(1)} GB`, `${mid.toFixed(1)} GB`, `${lo.toFixed(1)} GB`];
}

function sensorGroupColor(group: TempSensor["group"]): string {
  if (group === "gpu") return "var(--blue)";
  if (group === "cpu") return "var(--amber)";
  return "var(--emerald)";
}

type Props = {
  active: boolean;
};

export default function Dashboard({ active }: Props) {
  const [viewMode, setViewMode] = useState<ViewMode>(getSavedViewMode);
  const [selectedPerf, setSelectedPerf] = useState<PerfKey>("cpu");
  const [cpuChartMode, setCpuChartMode] = useState<"grid" | "total">("grid");

  const [data, setData] = useState<StatusPayload | null>(null);
  const [live, setLive] = useState<LiveMetrics | null>(null);
  const [hist, setHist] = useState<TelemetryHistory>(EMPTY_HISTORY);

  const [fanBusy, setFanBusy] = useState(false);
  const [fanPct, setFanPct] = useState(50);
  const [sliderDirty, setSliderDirty] = useState(false);
  const [fanMsg, setFanMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const sliderDirtyRef = useRef(sliderDirty);
  sliderDirtyRef.current = sliderDirty;

  const switchMode = useCallback((next: ViewMode) => {
    setViewMode(next);
    try {
      localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
  }, []);

  const jumpToPerf = useCallback((key: PerfKey) => {
    setSelectedPerf(key);
    setViewMode("performance");
    try {
      localStorage.setItem(MODE_STORAGE_KEY, "performance");
    } catch {
      /* ignore storage errors */
    }
  }, []);

  const load = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const [statusRes, liveRes] = await Promise.allSettled([fetchStatus(), fetchLiveMetrics()]);
      const s = statusRes.status === "fulfilled" ? statusRes.value : null;
      const l = liveRes.status === "fulfilled" ? liveRes.value : null;

      if (s) {
        setData(s);
        setErr(null);
      } else if (statusRes.status === "rejected") {
        setErr(String(statusRes.reason));
      }

      if (l) {
        setLive(l);
        if (l.fans.length > 0 && !sliderDirtyRef.current) {
          setFanPct(fanTargetPercent(l.fans[0]));
        }
      }

      if (s || l) {
        setHist((prev) => {
          const next: TelemetryHistory = {
            cpu: s ? pushSample(prev.cpu, s.cpu.usage) : prev.cpu,
            perCore: prev.perCore,
            memGb: s?.memory ? pushSample(prev.memGb, s.memory.used / 1073741824) : prev.memGb,
            diskRead: s?.disk_io ? pushSample(prev.diskRead, s.disk_io.read_rate) : prev.diskRead,
            diskWrite: s?.disk_io ? pushSample(prev.diskWrite, s.disk_io.write_rate) : prev.diskWrite,
            rx: prev.rx,
            tx: prev.tx,
            cpuTemp: prev.cpuTemp,
            gpuTemp: prev.gpuTemp,
            power: s?.thermal ? pushSample(prev.power, s.thermal.system_power) : prev.power,
            gpu: { ...prev.gpu },
            sensors: { ...prev.sensors },
          };

          if (s?.cpu.per_core && s.cpu.per_core.length > 0) {
            next.perCore = s.cpu.per_core.map((v, i) => pushSample(prev.perCore[i] ?? [], v));
          }

          if (s) {
            const net = pickNetwork(s.network);
            next.rx = pushSample(prev.rx, net.rx);
            next.tx = pushSample(prev.tx, net.tx);
          }

          if (l) {
            if (l.temps.cpu_temp != null) {
              next.cpuTemp = pushSample(prev.cpuTemp, l.temps.cpu_temp);
            }
            if (l.temps.gpu_temp != null) {
              next.gpuTemp = pushSample(prev.gpuTemp, l.temps.gpu_temp);
            }
            for (const g of l.gpus) {
              const key = g.id || g.io_class;
              if (g.usage != null) {
                next.gpu[key] = pushSample(prev.gpu[key] ?? [], g.usage);
              }
            }
            for (const sen of l.sensors) {
              next.sensors[sen.key] = pushSample(prev.sensors[sen.key] ?? [], sen.celsius);
            }
          }

          return next;
        });
      }
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void load();
    const t = setInterval(() => void load(), POLL_MS);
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

  const mergedGpus = useMemo(
    () => mergeGpus(data?.gpu, live?.gpus),
    [data?.gpu, live?.gpus],
  );

  useEffect(() => {
    if (selectedPerf.startsWith("gpu-")) {
      const idx = Number(selectedPerf.slice(4));
      if (!Number.isFinite(idx) || idx < 0 || idx >= mergedGpus.length) {
        setSelectedPerf("cpu");
      }
    }
  }, [mergedGpus.length, selectedPerf]);

  if (err && !data) return <div className="pad err">{err}</div>;
  if (!data) return <div className="pad muted">Mengumpulkan metrik sistem…</div>;

  const mem = data.memory;
  const root = data.disks?.find((d) => d.mount === "/") ?? data.disks?.[0];
  const bat = data.batteries?.[0];
  const therm = data.thermal;
  const net = pickNetwork(data.network);
  const fans: FanInfo[] = live?.fans ?? [];
  const sensors: TempSensor[] = live?.sensors ?? [];
  const cpuTemp = live?.temps.cpu_temp ?? (therm && therm.cpu_temp > 0 ? therm.cpu_temp : null);
  const gpuTemp = live?.temps.gpu_temp ?? (therm && therm.gpu_temp > 0 ? therm.gpu_temp : null);
  const pressure = thermalPressureInfo(cpuTemp);
  const preset = detectFanPreset(fans[0]);
  const primaryFan = fans[0];
  const fanRatio =
    primaryFan && primaryFan.max > primaryFan.min
      ? clamp(((primaryFan.actual - primaryFan.min) / (primaryFan.max - primaryFan.min)) * 100)
      : 0;

  const gpuPeak = mergedGpus.reduce<number | null>((acc, g) => {
    if (g.usage == null) return acc;
    return acc == null ? g.usage : Math.max(acc, g.usage);
  }, null);
  const sysGpuValue = gpuPeak ?? fanRatio;
  const sysGpuLabel = gpuPeak != null ? "GPU" : "Kipas";
  const sysGpuReadout = gpuPeak != null ? `${gpuPeak.toFixed(0)}%` : `${primaryFan?.actual ?? 0}`;

  const procs: LiveProcess[] =
    live && live.top_processes.length > 0
      ? live.top_processes.slice(0, 12)
      : (data.top_processes ?? []).slice(0, 12).map((p) => ({
          pid: p.pid,
          name: p.name,
          cpu: p.cpu,
          memory_bytes: p.memory_bytes,
        }));

  const maxProcCpu = Math.max(25, ...procs.map((p) => p.cpu));
  const totalNetMbs = net.rx + net.tx;
  const netBarPct = Math.min(100, (totalNetMbs / Math.max(10, ...hist.rx, ...hist.tx)) * 100);
  const scoreColor =
    data.health_score >= 85
      ? "var(--emerald)"
      : data.health_score >= 60
        ? "var(--amber)"
        : "var(--coral)";
  const memAxisLabels = formatGbAxis(hist.memGb, (mem?.total ?? 0) / 1073741824);
  const activeGpu = selectedPerf.startsWith("gpu-")
    ? mergedGpus[Number(selectedPerf.slice(4))] ?? null
    : null;

  const fanControlCard = fans.length > 0 && (
    <section className="card">
      <div className="row between wrap gap">
        <div>
          <span className="label">
            Kontrol Kipas · {fans[0].mode === 1 ? "Manual" : "Otomatis"}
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

      <div className="fan-meters">
        {fans.map((f) => {
          const pct = f.max > f.min ? clamp(((f.actual - f.min) / (f.max - f.min)) * 100) : 0;
          return (
            <div className="fan-meter-row" key={f.id}>
              <span className="mono tiny muted">Fan {f.id}</span>
              <div className="grow">
                <LedBar value={pct} segments={28} tone="blue" height={8} />
              </div>
              <span className="mono tiny">{f.actual} RPM</span>
            </div>
          );
        })}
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
  );

  return (
    <div className="pad stack dashboard-shell">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div style={{ minWidth: 0 }}>
          <h1>Status</h1>
          <p className="muted small">
            {data.hardware.model} · {data.hardware.cpu_model} · {data.hardware.total_ram} ·{" "}
            {data.hardware.os_version}
          </p>
        </div>

        <div className="row gap">
          <div className="seg" role="tablist" aria-label="Mode tampilan Status">
            <button
              role="tab"
              aria-selected={viewMode === "summary"}
              className={viewMode === "summary" ? "on" : ""}
              onClick={() => switchMode("summary")}
            >
              Ringkasan
            </button>
            <button
              role="tab"
              aria-selected={viewMode === "performance"}
              className={viewMode === "performance" ? "on" : ""}
              onClick={() => switchMode("performance")}
            >
              Performa
            </button>
          </div>
          <div className="score">
            <span className="score-num" style={{ color: scoreColor }}>
              {data.health_score}
            </span>
            <span className="muted tiny">{data.health_score_msg}</span>
          </div>
        </div>
      </header>

      {err && <div className="err">{err}</div>}

      {viewMode === "summary" ? (
        <div className="stack cockpit-stack">
          <section className="cockpit-top">
            <div className="card cockpit-card sys-card">
              <div className="row between">
                <span className="label inst-label">SYS</span>
                <span className="mono tiny" style={{ color: "var(--accent)" }}>
                  {therm ? `${therm.system_power.toFixed(1)} W` : "—"}
                </span>
              </div>
              <div className="sys-meters">
                <div className="sys-col">
                  <span className="tiny muted">CPU</span>
                  <LedBar value={data.cpu.usage} segments={18} orientation="vertical" tone="emerald" height={152} />
                  <span className="mono tiny" style={{ color: "var(--emerald)" }}>
                    {data.cpu.usage.toFixed(0)}%
                  </span>
                </div>
                <div className="sys-col">
                  <span className="tiny muted">RAM</span>
                  <LedBar value={mem?.used_percent ?? 0} segments={18} orientation="vertical" tone="purple" height={152} />
                  <span className="mono tiny" style={{ color: "var(--purple)" }}>
                    {clamp(mem?.used_percent).toFixed(0)}%
                  </span>
                </div>
                <div className="sys-col">
                  <span className="tiny muted">Suhu</span>
                  <LedBar
                    value={pressure.pct}
                    segments={18}
                    orientation="vertical"
                    tone="thermal"
                    height={152}
                  />
                  <span className="mono tiny" style={{ color: pressure.tone }}>
                    {cpuTemp != null ? `${cpuTemp.toFixed(0)}°` : "—"}
                  </span>
                </div>
                <div className="sys-col">
                  <span className="tiny muted">{sysGpuLabel}</span>
                  <LedBar value={sysGpuValue} segments={18} orientation="vertical" tone="blue" height={152} />
                  <span className="mono tiny" style={{ color: "var(--blue)" }}>
                    {sysGpuReadout}
                  </span>
                </div>
              </div>
            </div>

            <div className="card cockpit-card cpu-overview-card">
              <div className="row between gap">
                <div className="row gap">
                  <span className="label inst-label">CPU OVERVIEW</span>
                  <span className="tiny mono legend-chip" style={{ color: "var(--emerald)" }}>
                    ● Utilisasi
                  </span>
                  <span className="tiny mono legend-chip" style={{ color: "var(--amber)" }}>
                    ● Suhu
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 15, fontWeight: 600, color: "var(--accent)" }}>
                  {data.cpu.usage.toFixed(1)}%
                </span>
              </div>
              <OscilloscopeChart
                height={154}
                leftMax={100}
                leftMin={0}
                rightMax={110}
                rightMin={0}
                leftLabels={["100%", "50%", "0%"]}
                rightLabels={["110°", "55°", "0°"]}
                series={[
                  {
                    label: "Utilisasi",
                    data: hist.cpu,
                    color: "var(--emerald)",
                    fill: true,
                    axis: "left",
                  },
                  {
                    label: "Suhu",
                    data: hist.cpuTemp,
                    color: "var(--amber)",
                    axis: "right",
                  },
                ]}
              />
              <div className="row between muted tiny mono">
                <span>
                  {data.cpu.logical_cpu ?? data.cpu.per_core?.length ?? "—"} core logis · load{" "}
                  {data.cpu.load1?.toFixed(2) ?? "—"}
                </span>
                <span>uptime {data.uptime}</span>
              </div>
            </div>

            <div className="card cockpit-card procs-card">
              <div className="row between">
                <span className="label inst-label">TOP PROSES</span>
                <span className="muted tiny mono">{procs.length} aktif</span>
              </div>
              <div className="top-proc-head tiny muted mono">
                <span>PID</span>
                <span>Nama</span>
                <span style={{ textAlign: "right" }}>CPU</span>
                <span style={{ textAlign: "right" }}>RAM</span>
              </div>
              <div className="top-proc-list">
                {procs.map((p) => {
                  const ratio = Math.min(100, (p.cpu / maxProcCpu) * 100);
                  const fillTone =
                    p.cpu >= 25
                      ? "var(--coral-soft)"
                      : p.cpu >= 1
                        ? "var(--emerald-soft)"
                        : "transparent";
                  const cpuTone =
                    p.cpu >= 25 ? "var(--coral)" : p.cpu >= 1 ? "var(--emerald)" : "var(--muted)";
                  return (
                    <div className="top-proc-row" key={p.pid} title={`${p.name} (PID ${p.pid})`}>
                      <span
                        className="top-proc-bg"
                        style={{ width: `${ratio}%`, background: fillTone }}
                      />
                      <span className="mono tiny muted top-proc-cell">{p.pid}</span>
                      <span className="top-proc-name top-proc-cell">{p.name}</span>
                      <span className="mono tiny top-proc-cell" style={{ textAlign: "right", color: cpuTone }}>
                        {p.cpu.toFixed(1)}%
                      </span>
                      <span className="mono tiny muted top-proc-cell" style={{ textAlign: "right" }}>
                        {formatMemBytes(p.memory_bytes)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="card cockpit-card">
            <div className="row between">
              <span className="label inst-label">Utilisasi Memori</span>
              <span className="mono small" style={{ color: "var(--purple)" }}>
                {formatMemBytes(mem?.used ?? 0)} / {formatMemBytes(mem?.total ?? 0)}
              </span>
            </div>
            <div className="mem-overview">
              <div className="sys-col">
                <LedBar value={mem?.used_percent ?? 0} segments={12} orientation="vertical" tone="purple" height={86} />
                <span className="mono tiny" style={{ color: "var(--purple)" }}>
                  {clamp(mem?.used_percent).toFixed(1)}%
                </span>
              </div>
              <div className="grow">
                <OscilloscopeChart
                  height={104}
                  leftMin="auto"
                  leftLabels={memAxisLabels}
                  gridCols={16}
                  gridRows={3}
                  series={[
                    {
                      label: "Memori",
                      data: hist.memGb,
                      color: "var(--purple)",
                      fill: true,
                    },
                  ]}
                />
              </div>
            </div>
            <div className="row between wrap gap muted tiny mono">
              <span>Tersedia {formatMemBytes(mem?.available ?? 0)}</span>
              <span>Cache {formatMemBytes(mem?.cached ?? 0)}</span>
              <span>
                Swap {formatMemBytes(mem?.swap_used ?? 0)} / {formatMemBytes(mem?.swap_total ?? 0)}
              </span>
              <span>Tekanan {mem?.pressure ?? "—"}</span>
            </div>
          </section>

          <section className="cockpit-bottom">
            <button
              className="card cockpit-card strip-btn"
              onClick={() => jumpToPerf("network")}
            >
              <div className="row between">
                <span className="label" style={{ color: "var(--blue)" }}>
                  Jaringan
                </span>
                <span className="mono small" style={{ color: "var(--blue)" }}>
                  {formatRate(totalNetMbs)}
                </span>
              </div>
              <div className="row between muted tiny mono">
                <span>
                  ↓ {formatRate(net.rx)} · ↑ {formatRate(net.tx)}
                </span>
                <span>{net.iface ?? "—"}</span>
              </div>
              <LedBar value={netBarPct} segments={24} tone="blue" height={9} />
            </button>

            <button
              className="card cockpit-card strip-btn"
              onClick={() => jumpToPerf("disk")}
            >
              <div className="row between">
                <span className="label" style={{ color: "var(--emerald)" }}>
                  Disk {root?.mount ?? "/"}
                </span>
                <span className="mono small" style={{ color: "var(--emerald)" }}>
                  {root ? `${root.used_percent.toFixed(1)}%` : "—"}
                </span>
              </div>
              <div className="row between muted tiny mono">
                <span>
                  R {data.disk_io?.read_rate.toFixed(1) ?? "0.0"} · W{" "}
                  {data.disk_io?.write_rate.toFixed(1) ?? "0.0"} MB/s
                </span>
                <span>SMART {root?.smart_status ?? "—"}</span>
              </div>
              <LedBar value={root?.used_percent ?? 0} segments={24} tone="emerald" height={9} />
            </button>

            <button
              className="card cockpit-card strip-btn"
              onClick={() => jumpToPerf("thermals")}
            >
              <div className="row between">
                <span className="label" style={{ color: pressure.tone }}>
                  Termal & Kipas
                </span>
                <span className="mono small" style={{ color: pressure.tone }}>
                  {pressure.label}
                </span>
              </div>
              <div className="row between muted tiny mono">
                <span>
                  CPU {cpuTemp != null ? `${cpuTemp.toFixed(1)}°C` : "—"} · GPU{" "}
                  {gpuTemp != null ? `${gpuTemp.toFixed(1)}°C` : "—"}
                </span>
                <span>{primaryFan ? `${primaryFan.actual} RPM` : "—"}</span>
              </div>
              <LedBar value={pressure.pct} segments={24} tone="pressure" height={9} />
            </button>
          </section>
        </div>
      ) : (
        <section className="perf-layout">
          <aside className="perf-rail">
            <button
              className={selectedPerf === "cpu" ? "perf-item on" : "perf-item"}
              onClick={() => setSelectedPerf("cpu")}
            >
              <div className="perf-item-meta">
                <span className="perf-item-title">
                  <span className="perf-dot" style={{ background: "var(--emerald)" }} />
                  CPU
                </span>
                <span className="mono tiny" style={{ color: "var(--emerald)" }}>
                  {data.cpu.usage.toFixed(1)}%
                </span>
                <span className="tiny muted">
                  {data.cpu.logical_cpu ?? data.cpu.per_core?.length ?? "—"} core logis
                </span>
              </div>
              <MiniSparkBox
                data={hist.cpu}
                secondary={hist.cpuTemp.map((v) => (v / 110) * 100)}
                color="var(--emerald)"
                secondaryColor="var(--amber)"
                borderColor="var(--emerald)"
                max={100}
              />
            </button>

            <button
              className={selectedPerf === "memory" ? "perf-item on" : "perf-item"}
              onClick={() => setSelectedPerf("memory")}
            >
              <div className="perf-item-meta">
                <span className="perf-item-title">
                  <span className="perf-dot" style={{ background: "var(--purple)" }} />
                  Memori
                </span>
                <span className="mono tiny" style={{ color: "var(--purple)" }}>
                  {formatMemBytes(mem?.used ?? 0)} / {formatMemBytes(mem?.total ?? 0)}
                </span>
                <span className="tiny muted">{clamp(mem?.used_percent).toFixed(1)}%</span>
              </div>
              <MiniSparkBox
                data={hist.memGb}
                color="var(--purple)"
                borderColor="var(--purple)"
                min="auto"
              />
            </button>

            <button
              className={selectedPerf === "disk" ? "perf-item on" : "perf-item"}
              onClick={() => setSelectedPerf("disk")}
            >
              <div className="perf-item-meta">
                <span className="perf-item-title">
                  <span className="perf-dot" style={{ background: "var(--emerald)" }} />
                  Disk
                </span>
                <span className="mono tiny" style={{ color: "var(--emerald)" }}>
                  {root ? `${root.used_percent.toFixed(1)}%` : "—"}
                </span>
                <span className="tiny muted">
                  {root?.smart_status ? `SMART ${root.smart_status}` : root?.fstype ?? "SSD"}
                </span>
              </div>
              <MiniSparkBox
                data={hist.diskRead}
                secondary={hist.diskWrite}
                color="var(--emerald)"
                secondaryColor="var(--amber)"
                borderColor="var(--emerald)"
              />
            </button>

            <button
              className={selectedPerf === "network" ? "perf-item on" : "perf-item"}
              onClick={() => setSelectedPerf("network")}
            >
              <div className="perf-item-meta">
                <span className="perf-item-title">
                  <span className="perf-dot" style={{ background: "var(--blue)" }} />
                  Jaringan
                </span>
                <span className="mono tiny" style={{ color: "var(--blue)" }}>
                  ↓ {formatRate(net.rx)}
                </span>
                <span className="tiny muted">↑ {formatRate(net.tx)}</span>
              </div>
              <MiniSparkBox
                data={hist.rx}
                secondary={hist.tx}
                color="var(--blue)"
                secondaryColor="var(--amber)"
                borderColor="var(--blue)"
              />
            </button>

            {mergedGpus.map((g) => (
              <button
                key={g.key}
                className={selectedPerf === g.key ? "perf-item on" : "perf-item"}
                onClick={() => setSelectedPerf(g.key)}
              >
                <div className="perf-item-meta">
                  <span className="perf-item-title">
                    <span className="perf-dot" style={{ background: "var(--blue)" }} />
                    GPU {g.index}
                  </span>
                  <span className="mono tiny" style={{ color: "var(--blue)" }}>
                    {g.usage != null ? `${g.usage.toFixed(0)}%` : "—"}
                  </span>
                  <span className="tiny muted perf-ellipsis" title={g.name}>
                    {g.name}
                  </span>
                </div>
                <MiniSparkBox
                  data={hist.gpu[g.histKey] ?? []}
                  color="var(--blue)"
                  borderColor="var(--blue)"
                  max={100}
                />
              </button>
            ))}

            <button
              className={selectedPerf === "energy" ? "perf-item on" : "perf-item"}
              onClick={() => setSelectedPerf("energy")}
            >
              <div className="perf-item-meta">
                <span className="perf-item-title">
                  <span className="perf-dot" style={{ background: "var(--coral)" }} />
                  Energi
                </span>
                <span className="mono tiny" style={{ color: "var(--coral)" }}>
                  {therm ? `${therm.system_power.toFixed(1)} W` : "—"}
                </span>
                <span className="tiny muted">
                  {bat ? `Baterai ${bat.percent}%` : "Daya AC"}
                </span>
              </div>
              <MiniSparkBox
                data={hist.power}
                color="var(--coral)"
                borderColor="var(--coral)"
                min="auto"
              />
            </button>

            <button
              className={selectedPerf === "thermals" ? "perf-item on" : "perf-item"}
              onClick={() => setSelectedPerf("thermals")}
            >
              <div className="perf-item-meta">
                <span className="perf-item-title">
                  <span className="perf-dot" style={{ background: "var(--amber)" }} />
                  Termal & Kipas
                </span>
                <span className="mono tiny" style={{ color: pressure.tone }}>
                  {cpuTemp != null ? `${cpuTemp.toFixed(1)}°C` : "—"}
                </span>
                <span className="tiny muted">
                  {primaryFan ? `${primaryFan.actual} RPM` : pressure.label}
                </span>
              </div>
              <MiniSparkBox
                data={hist.cpuTemp}
                secondary={hist.gpuTemp}
                color="var(--amber)"
                secondaryColor="var(--blue)"
                borderColor="var(--amber)"
                max={110}
              />
            </button>
          </aside>

          <div className="perf-detail stack">
            {selectedPerf === "cpu" && (
              <>
                <div className="card">
                  <div className="row between wrap gap">
                    <div>
                      <h2 className="detail-title">CPU</h2>
                      <p className="muted tiny">{data.hardware.cpu_model}</p>
                    </div>
                    <div className="row gap">
                      <div className="seg">
                        <button
                          className={cpuChartMode === "grid" ? "on" : ""}
                          onClick={() => setCpuChartMode("grid")}
                        >
                          Per-Core (Grid)
                        </button>
                        <button
                          className={cpuChartMode === "total" ? "on" : ""}
                          onClick={() => setCpuChartMode("total")}
                        >
                          Total
                        </button>
                      </div>
                      <span className="mono detail-value" style={{ color: "var(--emerald)" }}>
                        {data.cpu.usage.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <LedBar value={data.cpu.usage} segments={36} tone="emerald" height={10} />

                  {cpuChartMode === "grid" && data.cpu.per_core && data.cpu.per_core.length > 0 ? (
                    <div className="core-charts-grid">
                      {data.cpu.per_core.map((v, idx) => (
                        <div className="core-chart-card" key={idx}>
                          <div className="row between tiny mono">
                            <span className="muted">CPU {idx}</span>
                            <span style={{ color: v >= 80 ? "var(--coral)" : v >= 50 ? "var(--amber)" : "var(--emerald)" }}>
                              {v.toFixed(0)}%
                            </span>
                          </div>
                          <OscilloscopeChart
                            height={52}
                            leftMax={100}
                            gridCols={4}
                            gridRows={2}
                            compact
                            series={[
                              {
                                data: hist.perCore[idx] ?? [v],
                                color: v >= 80 ? "var(--coral)" : "var(--emerald)",
                                fill: true,
                              },
                            ]}
                          />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <OscilloscopeChart
                      height={190}
                      leftMax={100}
                      rightMax={110}
                      leftLabels={["100%", "50%", "0%"]}
                      rightLabels={["110°", "55°", "0°"]}
                      series={[
                        { data: hist.cpu, color: "var(--emerald)", fill: true, axis: "left" },
                        { data: hist.cpuTemp, color: "var(--amber)", axis: "right" },
                      ]}
                    />
                  )}
                </div>

                <div className="spec-grid">
                  <div className="spec-card">
                    <span className="label">Utilisasi</span>
                    <span className="mono spec-val">{data.cpu.usage.toFixed(1)}%</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Load 1 / 5 / 15m</span>
                    <span className="mono spec-val">
                      {data.cpu.load1?.toFixed(2) ?? "—"} / {data.cpu.load5?.toFixed(2) ?? "—"} /{" "}
                      {data.cpu.load15?.toFixed(2) ?? "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Proses</span>
                    <span className="mono spec-val">{data.procs}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Uptime</span>
                    <span className="mono spec-val">{data.uptime}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Core Fisik</span>
                    <span className="mono spec-val">{data.cpu.core_count ?? "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Core Logis</span>
                    <span className="mono spec-val">
                      {data.cpu.logical_cpu ?? data.cpu.per_core?.length ?? "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Model</span>
                    <span className="small spec-val">{data.hardware.cpu_model}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Skor Kesehatan</span>
                    <span className="mono spec-val" style={{ color: scoreColor }}>
                      {data.health_score}
                    </span>
                  </div>
                </div>
              </>
            )}

            {selectedPerf === "memory" && (
              <>
                <div className="card">
                  <div className="row between">
                    <div>
                      <h2 className="detail-title">Memori</h2>
                      <p className="muted tiny">{data.hardware.total_ram} Total RAM</p>
                    </div>
                    <span className="mono detail-value" style={{ color: "var(--purple)" }}>
                      {clamp(mem?.used_percent).toFixed(1)}%
                    </span>
                  </div>
                  <LedBar value={mem?.used_percent ?? 0} segments={36} tone="purple" height={10} />
                  <OscilloscopeChart
                    height={210}
                    leftMin="auto"
                    leftLabels={memAxisLabels}
                    gridCols={14}
                    gridRows={4}
                    series={[{ data: hist.memGb, color: "var(--purple)", fill: true }]}
                  />
                </div>
                <div className="spec-grid">
                  <div className="spec-card">
                    <span className="label">Digunakan</span>
                    <span className="mono spec-val">{formatMemBytes(mem?.used ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Tersedia</span>
                    <span className="mono spec-val">{formatMemBytes(mem?.available ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Total</span>
                    <span className="mono spec-val">{formatMemBytes(mem?.total ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Cache</span>
                    <span className="mono spec-val">{formatMemBytes(mem?.cached ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Swap Terpakai</span>
                    <span className="mono spec-val">{formatMemBytes(mem?.swap_used ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Swap Total</span>
                    <span className="mono spec-val">{formatMemBytes(mem?.swap_total ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Tekanan</span>
                    <span className="mono spec-val">{mem?.pressure ?? "—"}</span>
                  </div>
                </div>
              </>
            )}

            {selectedPerf === "disk" && (
              <>
                <div className="card">
                  <div className="row between">
                    <div>
                      <h2 className="detail-title">Disk {root?.mount ?? "/"}</h2>
                      <p className="muted tiny mono">{root?.device ?? data.hardware.disk_size}</p>
                    </div>
                    <span className="mono detail-value" style={{ color: "var(--emerald)" }}>
                      {root ? `${root.used_percent.toFixed(1)}%` : "—"}
                    </span>
                  </div>
                  <LedBar value={root?.used_percent ?? 0} segments={36} tone="emerald" height={10} />
                  <div className="row gap tiny mono">
                    <span style={{ color: "var(--emerald)" }}>
                      ● Baca {data.disk_io?.read_rate.toFixed(1) ?? "0.0"} MB/s
                    </span>
                    <span style={{ color: "var(--amber)" }}>
                      ● Tulis {data.disk_io?.write_rate.toFixed(1) ?? "0.0"} MB/s
                    </span>
                  </div>
                  <OscilloscopeChart
                    height={190}
                    gridCols={14}
                    gridRows={4}
                    series={[
                      { data: hist.diskRead, color: "var(--emerald)", fill: true },
                      { data: hist.diskWrite, color: "var(--amber)" },
                    ]}
                  />
                </div>

                <div className="spec-grid">
                  <div className="spec-card">
                    <span className="label">Terpakai</span>
                    <span className="mono spec-val">{formatBytes(root?.used ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Bebas</span>
                    <span className="mono spec-val">
                      {formatBytes(root ? root.total - root.used : 0)}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Total</span>
                    <span className="mono spec-val">{formatBytes(root?.total ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Sistem File</span>
                    <span className="mono spec-val">{root?.fstype ?? "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">SMART</span>
                    <span className="mono spec-val">{root?.smart_status ?? "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Purgeable</span>
                    <span className="mono spec-val">{formatBytes(root?.purgeable ?? 0)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Sampah</span>
                    <span className="mono spec-val">
                      {typeof data.trash_size === "number" ? formatBytes(data.trash_size) : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Device</span>
                    <span className="mono tiny spec-val">{root?.device ?? "—"}</span>
                  </div>
                </div>

                {data.disks && data.disks.length > 1 && (
                  <div className="card">
                    <span className="label">Volume Lain</span>
                    <div className="stack" style={{ gap: 8 }}>
                      {data.disks
                        .filter((d) => d.mount !== root?.mount)
                        .map((d) => (
                          <div key={d.mount}>
                            <div className="row between tiny mono">
                              <span>{d.mount}</span>
                              <span>
                                {d.used_percent.toFixed(1)}% · {formatBytes(d.total - d.used)} bebas
                              </span>
                            </div>
                            <LedBar value={d.used_percent} segments={28} tone="emerald" height={7} />
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {selectedPerf === "network" && (
              <>
                <div className="card">
                  <div className="row between">
                    <div>
                      <h2 className="detail-title">Jaringan</h2>
                      <p className="muted tiny mono">
                        {net.iface ?? "—"} · {net.primaryIp || "Tidak ada IP aktif"}
                      </p>
                    </div>
                    <span className="mono detail-value" style={{ color: "var(--blue)" }}>
                      {formatRate(totalNetMbs)}
                    </span>
                  </div>
                  <LedBar value={netBarPct} segments={36} tone="blue" height={10} />
                  <div className="row gap tiny mono">
                    <span style={{ color: "var(--blue)" }}>● Unduh {formatRate(net.rx)}</span>
                    <span style={{ color: "var(--amber)" }}>● Unggah {formatRate(net.tx)}</span>
                  </div>
                  <OscilloscopeChart
                    height={190}
                    gridCols={14}
                    gridRows={4}
                    series={[
                      { data: hist.rx, color: "var(--blue)", fill: true },
                      { data: hist.tx, color: "var(--amber)" },
                    ]}
                  />
                </div>

                <div className="spec-grid">
                  <div className="spec-card">
                    <span className="label">Unduh</span>
                    <span className="mono spec-val">{formatRate(net.rx)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Unggah</span>
                    <span className="mono spec-val">{formatRate(net.tx)}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Interface Utama</span>
                    <span className="mono spec-val">{net.iface ?? "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Alamat IPv4</span>
                    <span className="mono spec-val">{net.primaryIp || "—"}</span>
                  </div>
                </div>

                {data.network && data.network.length > 0 && (
                  <div className="list">
                    <div className="list-head row between">
                      <span>Daftar Interface</span>
                      <span>{data.network.length} terdeteksi</span>
                    </div>
                    {data.network.map((iface) => (
                      <div className="net-row" key={iface.name}>
                        <span className="mono small">{iface.name}</span>
                        <span className="mono tiny muted">{iface.ip || "—"}</span>
                        <span className="mono tiny" style={{ textAlign: "right", color: "var(--blue)" }}>
                          ↓ {formatRate(iface.rx_rate_mbs)}
                        </span>
                        <span className="mono tiny" style={{ textAlign: "right", color: "var(--amber)" }}>
                          ↑ {formatRate(iface.tx_rate_mbs)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {activeGpu && (
              <>
                <div className="card">
                  <div className="row between">
                    <div>
                      <h2 className="detail-title">GPU {activeGpu.index}</h2>
                      <p className="muted tiny">{activeGpu.name}</p>
                    </div>
                    <span className="mono detail-value" style={{ color: "var(--blue)" }}>
                      {activeGpu.usage != null ? `${activeGpu.usage.toFixed(0)}%` : "—"}
                    </span>
                  </div>
                  <LedBar value={activeGpu.usage ?? 0} segments={36} tone="blue" height={10} />
                  <OscilloscopeChart
                    height={200}
                    leftMax={100}
                    leftLabels={["100%", "50%", "0%"]}
                    gridCols={14}
                    gridRows={4}
                    series={[
                      {
                        data: hist.gpu[activeGpu.histKey] ?? [],
                        color: "var(--blue)",
                        fill: true,
                      },
                    ]}
                  />
                </div>
                <div className="spec-grid">
                  <div className="spec-card">
                    <span className="label">Utilisasi</span>
                    <span className="mono spec-val">
                      {activeGpu.usage != null ? `${activeGpu.usage.toFixed(0)}%` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Suhu GPU</span>
                    <span className="mono spec-val" style={{ color: tempTone(activeGpu.temp ?? gpuTemp) }}>
                      {activeGpu.temp != null
                        ? `${activeGpu.temp.toFixed(0)}°C`
                        : gpuTemp != null
                          ? `${gpuTemp.toFixed(1)}°C`
                          : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">VRAM / Memori</span>
                    <span className="mono spec-val">
                      {activeGpu.vramUsed != null
                        ? `${formatMemBytes(activeGpu.vramUsed)}${
                            activeGpu.vramTotal ? ` / ${formatMemBytes(activeGpu.vramTotal)}` : ""
                          }`
                        : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Core Clock</span>
                    <span className="mono spec-val">
                      {activeGpu.coreClockMhz != null ? `${activeGpu.coreClockMhz} MHz` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Memory Clock</span>
                    <span className="mono spec-val">
                      {activeGpu.memClockMhz != null ? `${activeGpu.memClockMhz} MHz` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Daya GPU</span>
                    <span className="mono spec-val">
                      {activeGpu.powerW != null ? `${activeGpu.powerW.toFixed(1)} W` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Catatan</span>
                    <span className="small spec-val">
                      {formatGpuNote(activeGpu.note) || activeGpu.ioClass || "—"}
                    </span>
                  </div>
                </div>
              </>
            )}

            {selectedPerf === "energy" && (
              <>
                <div className="card">
                  <div className="row between">
                    <div>
                      <h2 className="detail-title">Energi & Baterai</h2>
                      <p className="muted tiny">
                        {bat ? `${bat.status} · ${bat.percent}%` : "Sumber daya AC"}
                      </p>
                    </div>
                    <span className="mono detail-value" style={{ color: "var(--coral)" }}>
                      {therm ? `${therm.system_power.toFixed(1)} W` : "—"}
                    </span>
                  </div>
                  <LedBar
                    value={
                      therm
                        ? Math.min(100, (therm.system_power / Math.max(therm.adapter_power || 100, 100)) * 100)
                        : 0
                    }
                    segments={36}
                    tone="coral"
                    height={10}
                  />
                  <OscilloscopeChart
                    height={190}
                    leftMin="auto"
                    gridCols={14}
                    gridRows={4}
                    series={[{ data: hist.power, color: "var(--coral)", fill: true }]}
                  />
                </div>
                <div className="spec-grid">
                  <div className="spec-card">
                    <span className="label">Daya Sistem</span>
                    <span className="mono spec-val">
                      {therm ? `${therm.system_power.toFixed(1)} W` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Adaptor</span>
                    <span className="mono spec-val">
                      {therm ? `${therm.adapter_power.toFixed(0)} W` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Daya Baterai</span>
                    <span className="mono spec-val">
                      {therm?.battery_power != null ? `${therm.battery_power.toFixed(2)} W` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Level Baterai</span>
                    <span className="mono spec-val">{bat ? `${bat.percent}%` : "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Status</span>
                    <span className="mono spec-val">{bat?.status ?? "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Kesehatan</span>
                    <span className="mono spec-val">{bat?.health ?? "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Siklus</span>
                    <span className="mono spec-val">{bat?.cycle_count ?? "—"}</span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Kapasitas Maks</span>
                    <span className="mono spec-val">
                      {bat?.capacity != null ? `${bat.capacity}%` : "—"}
                    </span>
                  </div>
                  <div className="spec-card">
                    <span className="label">Suhu Baterai</span>
                    <span className="mono spec-val">
                      {therm ? `${therm.battery_temp.toFixed(1)}°C` : "—"}
                    </span>
                  </div>
                </div>
              </>
            )}

            {selectedPerf === "thermals" && (
              <>
                <div className="card">
                  <div className="row between">
                    <div>
                      <h2 className="detail-title">Termal & Kipas</h2>
                      <p className="muted tiny">Tekanan termal: {pressure.label}</p>
                    </div>
                    <span className="mono detail-value" style={{ color: pressure.tone }}>
                      {cpuTemp != null ? `${cpuTemp.toFixed(1)}°C` : "—"}
                    </span>
                  </div>
                  <LedBar value={pressure.pct} segments={36} tone="thermal" height={10} />
                  <div className="row gap tiny mono">
                    <span style={{ color: "var(--amber)" }}>
                      ● CPU {cpuTemp != null ? `${cpuTemp.toFixed(1)}°C` : "—"}
                    </span>
                    <span style={{ color: "var(--blue)" }}>
                      ● GPU {gpuTemp != null ? `${gpuTemp.toFixed(1)}°C` : "—"}
                    </span>
                  </div>
                  <OscilloscopeChart
                    height={175}
                    leftMin={0}
                    leftMax={110}
                    leftLabels={["110°", "55°", "0°"]}
                    gridCols={14}
                    gridRows={4}
                    series={[
                      { data: hist.cpuTemp, color: "var(--amber)", fill: true },
                      { data: hist.gpuTemp, color: "var(--blue)" },
                    ]}
                  />
                </div>

                {fanControlCard}

                {sensors.length > 0 && (
                  <div className="stack" style={{ gap: 8 }}>
                    <span className="label">Sensor Suhu AppleSMC ({sensors.length})</span>
                    <div className="sensor-charts-grid">
                      {sensors.map((sen) => {
                        const color = sensorGroupColor(sen.group);
                        return (
                          <div className="card sensor-card" key={sen.key}>
                            <div className="row between gap">
                              <span className="small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {sen.label}{" "}
                                <span className="muted tiny mono">({sen.key})</span>
                              </span>
                              <span className="mono small" style={{ color: tempTone(sen.celsius) }}>
                                {sen.celsius.toFixed(1)}°C
                              </span>
                            </div>
                            <OscilloscopeChart
                              height={54}
                              leftMin={20}
                              leftMax={110}
                              gridCols={6}
                              gridRows={2}
                              compact
                              series={[
                                {
                                  data: hist.sensors[sen.key] ?? [sen.celsius],
                                  color,
                                  fill: true,
                                },
                              ]}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      <footer className="status-strip mono tiny muted">
        <span className="status-live">
          <span className="live-dot" />
          Live
        </span>
        <span>{data.procs} proses</span>
        <span>IP {net.primaryIp || "—"}</span>
        <span>
          Kipas {primaryFan ? `${primaryFan.actual} RPM (${primaryFan.mode === 1 ? "manual" : "auto"})` : "—"}
        </span>
        <span>
          Sampah {typeof data.trash_size === "number" ? formatBytes(data.trash_size) : "—"}
        </span>
        <span className="status-updated">
          Diperbarui {new Date(data.collected_at).toLocaleTimeString()}
        </span>
      </footer>
    </div>
  );
}
