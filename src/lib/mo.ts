import { invoke } from "@tauri-apps/api/core";

export type CmdResult = { code: number; stdout: string; stderr: string };

export type MoInfo = {
  available: boolean;
  binary_path: string;
  version: string | null;
  arch: string;
};

export const runMo = (args: string[]) => invoke<CmdResult>("run_mo", { args });
export const fetchMoInfo = () => invoke<MoInfo>("mo_info");
export const reveal = (path: string) => invoke<void>("reveal", { path });
export const openFile = (path: string) => invoke<void>("open_file", { path });
export const trash = (path: string) => invoke<void>("trash", { path });
export const trashMany = (paths: string[]) => invoke<void>("trash_many", { paths });
export const homeDir = () => invoke<string>("home_dir");
export const fetchAppVersion = () => invoke<string>("app_version");

export type UpdateCheckResult = {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  release_url: string;
  release_notes: string | null;
  published_at: string | null;
};

export const checkUpdate = () => invoke<UpdateCheckResult>("check_update");
export type TrayMetricsConfig = {
  enabled: boolean;
  cpu: boolean;
  ram: boolean;
  cpu_temp: boolean;
  gpu_temp: boolean;
};

export const DEFAULT_TRAY_METRICS: TrayMetricsConfig = {
  enabled: false,
  cpu: true,
  ram: true,
  cpu_temp: true,
  gpu_temp: true,
};

export const getSavedTrayMetrics = (): TrayMetricsConfig => {
  try {
    const raw = localStorage.getItem("mole:trayMetricsConfig");
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TrayMetricsConfig>;
      return {
        enabled: Boolean(parsed.enabled),
        cpu: parsed.cpu ?? true,
        ram: parsed.ram ?? true,
        cpu_temp: parsed.cpu_temp ?? true,
        gpu_temp: parsed.gpu_temp ?? true,
      };
    }
  } catch {
    /* ignore corrupt config */
  }
  const legacyEnabled = localStorage.getItem("mole:trayMetrics") === "1";
  return { ...DEFAULT_TRAY_METRICS, enabled: legacyEnabled };
};

export const setTrayMetrics = (config: TrayMetricsConfig) =>
  invoke<void>("set_tray_metrics", { config });

export const saveTrayMetrics = (config: TrayMetricsConfig) => {
  localStorage.setItem("mole:trayMetricsConfig", JSON.stringify(config));
  localStorage.setItem("mole:trayMetrics", config.enabled ? "1" : "0");
  return setTrayMetrics(config);
};

export type ScreenCleanStatus = {
  active: boolean;
  locked: boolean;
  trusted: boolean;
};

export type CaffeinateStatus = {
  active: boolean;
  expires_at_ms: number | null;
  label: string | null;
};

export type QuickActionId = "flush_dns" | "restart_finder" | "restart_dock" | "empty_trash";

export const accessibilityTrusted = () => invoke<boolean>("accessibility_trusted");
export const openAccessibilitySettings = () => invoke<void>("open_accessibility_settings");
export const fetchScreenCleanStatus = () => invoke<ScreenCleanStatus>("screen_clean_status");
export const startScreenClean = () => invoke<ScreenCleanStatus>("start_screen_clean");
export const stopScreenClean = () => invoke<ScreenCleanStatus>("stop_screen_clean");

export const fetchCaffeinateStatus = () => invoke<CaffeinateStatus>("caffeinate_status");
export const startCaffeinate = (minutes?: number) =>
  invoke<CaffeinateStatus>("caffeinate_start", { minutes: minutes ?? null });
export const stopCaffeinate = () => invoke<CaffeinateStatus>("caffeinate_stop");
export const runQuickAction = (action: QuickActionId) =>
  invoke<string>("quick_action", { action });

export type StartupItem = {
  label: string;
  path: string;
  scope: "user" | "global" | "daemon" | string;
  program: string;
  run_at_load: boolean;
  keep_alive: boolean;
  disabled: boolean;
  running_pid: number | null;
};

export type ListeningPort = {
  pid: number;
  process: string;
  user: string;
  protocol: string;
  address: string;
  port: number;
  ip_versions: string[];
};

export type SystemInfoCategory =
  | "hardware"
  | "displays"
  | "memory"
  | "storage"
  | "network"
  | "power"
  | "audio"
  | "bluetooth";

export type SystemInfoSection = {
  title: string;
  rows: [string, string][];
};

export type SystemInfoPayload = {
  category: string;
  sections: SystemInfoSection[];
  raw_text: string;
};

export const listStartupItems = () => invoke<StartupItem[]>("list_startup_items");
export const toggleStartupItem = (label: string, path: string, enable: boolean) =>
  invoke<string>("toggle_startup_item", { label, path, enable });

export const listListeningPorts = () => invoke<ListeningPort[]>("list_listening_ports");
export const killPortProcess = (pid: number, force: boolean) =>
  invoke<string>("kill_port_process", { pid, force });

export const fetchSystemInfo = (category: SystemInfoCategory) =>
  invoke<SystemInfoPayload>("fetch_system_info", { category });

export type ThemeMode = "dark" | "light" | "system";

export const applyTheme = (mode: ThemeMode) => {
  document.documentElement.dataset.theme = mode;
};

export const getSavedTheme = (): ThemeMode => {
  const raw = localStorage.getItem("mole:theme");
  return raw === "light" || raw === "system" ? raw : "dark";
};

export type StatusPayload = {
  collected_at: string;
  host: string;
  uptime: string;
  procs: number;
  health_score: number;
  health_score_msg: string;
  hardware: {
    model: string;
    cpu_model: string;
    total_ram: string;
    disk_size: string;
    os_version: string;
    refresh_rate?: string;
  };
  cpu: {
    usage: number;
    per_core?: number[];
    load1?: number;
    load5?: number;
    load15?: number;
    core_count?: number;
    logical_cpu?: number;
  };
  gpu?: { name: string; usage: number; note?: string }[];
  memory?: {
    used: number;
    total: number;
    available?: number;
    used_percent: number;
    swap_used?: number;
    swap_total?: number;
    cached?: number;
    pressure?: string;
  };
  disks?: {
    mount: string;
    device?: string;
    used: number;
    total: number;
    used_percent: number;
    fstype: string;
    external: boolean;
    smart_status?: string;
    purgeable?: number;
  }[];
  trash_size?: number;
  trash_approx?: boolean;
  disk_io?: { read_rate: number; write_rate: number };
  batteries?: {
    percent: number;
    status: string;
    time_left?: string;
    health: string;
    cycle_count: number;
    capacity?: number;
  }[];
  thermal?: {
    cpu_temp: number;
    gpu_temp: number;
    battery_temp: number;
    fan_speed: number;
    fan_count: number;
    system_power: number;
    adapter_power: number;
    battery_power?: number;
  };
  network?: { name: string; rx_rate_mbs: number; tx_rate_mbs: number; ip: string }[];
  network_history?: { rx_history: number[]; tx_history: number[] };
  top_processes?: {
    pid: number;
    name: string;
    cpu: number;
    memory: number;
    memory_bytes: number;
  }[];
};

export type TempsPayload = {
  cpu_temp: number | null;
  gpu_temp: number | null;
};

export type TempSensor = {
  key: string;
  label: string;
  group: "cpu" | "gpu" | "system" | string;
  celsius: number;
};

export type GpuLiveMetric = {
  id: string;
  io_class: string;
  name: string;
  usage: number | null;
  temp: number | null;
  vram_used: number | null;
  vram_total: number | null;
  core_clock_mhz: number | null;
  mem_clock_mhz: number | null;
  power_w: number | null;
};

export type LiveProcess = {
  pid: number;
  name: string;
  cpu: number;
  memory_bytes: number;
};

export type LiveMetrics = {
  temps: TempsPayload;
  sensors: TempSensor[];
  fans: FanInfo[];
  gpus: GpuLiveMetric[];
  top_processes: LiveProcess[];
};

export type FanInfo = {
  id: number;
  actual: number;
  target: number;
  min: number;
  max: number;
  mode: number;
};

export type HistorySession = {
  command: string;
  run_id?: string;
  started_at: string;
  ended_at?: string;
  items: number;
  size: string;
  operation_count?: number;
  failed_tasks?: number;
  actions?: {
    removed?: number;
    trashed?: number;
    skipped?: number;
    failed?: number;
    rebuilt?: number;
    other?: number;
  };
};

export type HistoryPayload = {
  logs?: { operations?: string; deletions?: string };
  sessions: HistorySession[];
};

export type AnalyzeEntry = {
  name: string;
  path: string;
  size: number;
  is_dir: boolean;
  scan_status?: string;
};

export type AnalyzePayload = {
  scan_status: string;
  path: string;
  entries: AnalyzeEntry[];
};

export const fetchFans = () => invoke<FanInfo[]>("fans");
export const fetchTemps = () => invoke<TempsPayload>("temps");
export const fetchLiveMetrics = () => invoke<LiveMetrics>("live_metrics");
export const controlFan = (mode: "auto" | "cool" | "max" | "percent", percent?: number) =>
  invoke<string>("fan_control", { mode, percent });

export const fetchHistory = async (): Promise<HistoryPayload> => {
  const r = await runMo(["history", "--json"]);
  if (r.code !== 0) throw new Error(r.stderr || "history failed");
  return JSON.parse(r.stdout);
};

export const fetchStatus = async (): Promise<StatusPayload> => {
  const r = await runMo(["status", "--json"]);
  if (r.code !== 0) throw new Error(r.stderr || "status failed");
  return JSON.parse(r.stdout);
};

export const fetchAnalyze = async (path: string): Promise<AnalyzePayload> => {
  const r = await runMo(["analyze", "--json", path]);
  if (r.code !== 0) throw new Error(r.stderr || "analyze failed");
  return JSON.parse(r.stdout);
};

export const formatBytes = (n: number): string => {
  if (!n || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1000)), units.length - 1);
  const v = n / Math.pow(1000, i);
  return `${v >= 10 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
};

export const formatMemBytes = (n: number): string => {
  if (!n || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  const v = n / Math.pow(1024, i);
  const decimals = i >= 3 ? 1 : v >= 10 || i === 0 ? 0 : 1;
  return `${v.toFixed(decimals)} ${units[i]}`;
};

export const parseSizeBytes = (size: string): number => {
  const m = /([\d.]+)\s*([KMGT]?B)/i.exec(size || "");
  if (!m) return 0;
  const mult: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
  return parseFloat(m[1]) * (mult[m[2].toUpperCase()] ?? 1);
};

export const tempTone = (c?: number | null): string => {
  if (c == null || !Number.isFinite(c)) return "var(--muted)";
  if (c >= 82) return "var(--danger)";
  if (c >= 68) return "var(--warn)";
  return "var(--accent)";
};

export const formatGpuName = (raw: string): string => {
  if (!raw) return "GPU";
  const cleaned = raw.trim();
  const known: Record<string, string> = {
    AMDRadeonX6000_AMDNavi14GraphicsAccelerator: "AMD Radeon GPU",
    IntelAccelerator: "Intel Integrated GPU",
    AGXAccelerator: "Apple Silicon GPU",
  };
  if (known[cleaned]) return known[cleaned];
  if (cleaned.startsWith("kHW_") && cleaned.endsWith("Item")) {
    const inner = cleaned.slice(4, -4);
    return inner
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .replace(/([A-Za-z])(\d)/g, "$1 $2")
      .replace(/(\d)([A-Z][a-z])/g, "$1 $2")
      .trim();
  }
  return cleaned;
};

export const formatGpuNote = (note?: string): string => {
  if (!note) return "";
  return note
    .replace(/sppci_vendor_amd/gi, "AMD")
    .replace(/sppci_vendor_intel/gi, "Intel")
    .replace(/sppci_vendor_apple/gi, "Apple")
    .replace(/sppci_vendor_nvidia/gi, "NVIDIA")
    .trim();
};

export const pickNetwork = (list?: StatusPayload["network"]) => {
  const items = list ?? [];
  const withIp = items.find((n) => n.ip && n.ip.trim().length > 0);
  const rx = items.reduce((s, n) => s + (n.rx_rate_mbs || 0), 0);
  const tx = items.reduce((s, n) => s + (n.tx_rate_mbs || 0), 0);
  const active =
    items.find((n) => n.rx_rate_mbs > 0 || n.tx_rate_mbs > 0) ?? withIp ?? items[0];
  return {
    primaryIp: withIp?.ip ?? "",
    iface: withIp?.name ?? active?.name,
    rx,
    tx,
  };
};

export const detectFanPreset = (fan?: FanInfo): "auto" | "cool" | "max" | "custom" => {
  if (!fan || fan.mode === 0) return "auto";
  if (fan.max > fan.min && fan.target >= fan.max - 150) return "max";
  const mid = fan.min + (fan.max - fan.min) * 0.5;
  if (Math.abs(fan.target - mid) <= 250) return "cool";
  return "custom";
};

export const fanTargetPercent = (fan?: FanInfo): number => {
  if (!fan || fan.max <= fan.min) return 50;
  return Math.round(Math.max(0, Math.min(100, ((fan.target - fan.min) / (fan.max - fan.min)) * 100)));
};

export const summarizeHistory = (hist?: HistoryPayload | null) => {
  const sessions = hist?.sessions ?? [];
  const cleanedBytes = sessions
    .filter((s) => s.command === "clean" && (s.actions?.removed ?? 0) > 0)
    .reduce((sum, s) => sum + parseSizeBytes(s.size), 0);
  const cleanCount = sessions.filter((s) => s.command === "clean").length;
  const uninstalledCount = sessions.filter(
    (s) => s.command === "uninstall" && (s.actions?.trashed ?? 0) + (s.actions?.removed ?? 0) > 0,
  ).length;
  const optimizedCount = sessions.filter(
    (s) =>
      s.command === "optimize" &&
      (s.actions?.removed ?? 0) + (s.actions?.rebuilt ?? 0) + (s.actions?.other ?? 0) > 0,
  ).length;
  const purgeCount = sessions.filter(
    (s) => s.command === "purge" && (s.actions?.removed ?? 0) + (s.actions?.trashed ?? 0) > 0,
  ).length;
  return { cleanedBytes, cleanCount, uninstalledCount, optimizedCount, purgeCount };
};
