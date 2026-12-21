import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import Dashboard from "./views/Dashboard";
import Analyze from "./views/Analyze";
import ToolView from "./views/ToolView";
import History from "./views/History";
import Settings from "./views/Settings";
import Tools from "./views/Tools";
import {
  applyTheme,
  fetchMoInfo,
  getSavedTheme,
  setTrayMetrics,
  type MoInfo,
} from "./lib/mo";

type Tab =
  | "status"
  | "analyze"
  | "clean"
  | "uninstall"
  | "optimize"
  | "purge"
  | "installer"
  | "tools"
  | "history"
  | "settings";

type ToolTab = "clean" | "uninstall" | "optimize" | "purge" | "installer";

const NAV: { id: Tab; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "analyze", label: "Analyze" },
  { id: "clean", label: "Clean" },
  { id: "uninstall", label: "Uninstall" },
  { id: "optimize", label: "Optimize" },
  { id: "purge", label: "Purge" },
  { id: "installer", label: "Installer" },
  { id: "tools", label: "Tools" },
  { id: "history", label: "History" },
  { id: "settings", label: "Pengaturan" },
];

const TOOLS: {
  id: ToolTab;
  title: string;
  hint: string;
  baseArgs: string[];
  previewArgs: string[];
}[] = [
  {
    id: "clean",
    title: "Clean",
    hint: "Cache, log, dan sisa app. Review dulu sebelum hapus.",
    baseArgs: ["clean"],
    previewArgs: ["clean", "--dry-run"],
  },
  {
    id: "uninstall",
    title: "Uninstall",
    hint: "Hapus app beserta leftover. Default masuk Trash.",
    baseArgs: ["uninstall"],
    previewArgs: ["uninstall", "--dry-run"],
  },
  {
    id: "optimize",
    title: "Optimize",
    hint: "Refresh cache sistem dan perbaikan maintenance.",
    baseArgs: ["optimize"],
    previewArgs: ["optimize", "--dry-run"],
  },
  {
    id: "purge",
    title: "Purge",
    hint: "Buang artefak proyek lama (node_modules, build output).",
    baseArgs: ["purge"],
    previewArgs: ["purge", "--dry-run"],
  },
  {
    id: "installer",
    title: "Installer",
    hint: "Temukan dan buang file installer (.dmg, .pkg, .iso).",
    baseArgs: ["installer"],
    previewArgs: ["installer", "--dry-run"],
  },
];

const isToolTab = (t: Tab): t is ToolTab => TOOLS.some((x) => x.id === t);

export default function App() {
  const [tab, setTab] = useState<Tab>("status");
  const [mountedTools, setMountedTools] = useState<Set<ToolTab>>(new Set());
  const [runningTools, setRunningTools] = useState<Record<string, boolean>>({});
  const [moInfo, setMoInfo] = useState<MoInfo | null>(null);

  const loadMoInfo = useCallback(() => {
    void fetchMoInfo()
      .then((info) => setMoInfo(info))
      .catch(() => setMoInfo(null));
  }, []);

  const selectTab = useCallback((next: Tab) => {
    setTab(next);
    if (isToolTab(next)) {
      setMountedTools((prev) => {
        if (prev.has(next)) return prev;
        const copy = new Set(prev);
        copy.add(next);
        return copy;
      });
    }
  }, []);

  useEffect(() => {
    applyTheme(getSavedTheme());
    void setTrayMetrics(localStorage.getItem("mole:trayMetrics") === "1");
    loadMoInfo();
  }, [loadMoInfo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey) return;
      if (e.key === "," || e.key === "0") {
        e.preventDefault();
        selectTab("settings");
        return;
      }
      const idx = Number(e.key);
      if (idx >= 1 && idx <= Math.min(9, NAV.length)) {
        e.preventDefault();
        selectTab(NAV[idx - 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectTab]);

  useEffect(() => {
    const un = listen<string>("nav", (e) => {
      if (NAV.some((n) => n.id === e.payload)) {
        selectTab(e.payload as Tab);
      }
    });
    return () => {
      void un.then((f) => f());
    };
  }, [selectTab]);

  return (
    <div className="shell">
      <aside className="side">
        <div className="drag-strip" data-tauri-drag-region />
        <div className="brand" data-tauri-drag-region>
          <span className="dot" />
          My Mole
        </div>
        <nav>
          {NAV.map((n) => (
            <button
              key={n.id}
              className={tab === n.id ? "nav on" : "nav"}
              onClick={() => selectTab(n.id)}
            >
              <span>{n.label}</span>
              {runningTools[n.id] && <span className="run-dot" title="Proses berjalan" />}
            </button>
          ))}
        </nav>
        <p className="muted tiny side-foot">
          {moInfo
            ? moInfo.available
              ? `CLI ${moInfo.version ?? "?"} · ${moInfo.arch}`
              : "CLI tidak ditemukan"
            : "Memeriksa CLI…"}
        </p>
      </aside>

      <main className="main">
        {moInfo && !moInfo.available && (
          <div className="cli-banner">
            Binary <code>mo</code> tidak ditemukan di <code>{moInfo.binary_path}</code>. Pasang
            ulang CLI lokal lalu periksa di tab Pengaturan.
          </div>
        )}

        <div className={tab === "status" ? "tab-pane" : "tab-pane hidden"}>
          <Dashboard active={tab === "status"} />
        </div>

        <div className={tab === "analyze" ? "tab-pane" : "tab-pane hidden"}>
          <Analyze />
        </div>

        {TOOLS.map((tool) =>
          mountedTools.has(tool.id) ? (
            <div
              key={tool.id}
              className={tab === tool.id ? "tab-pane" : "tab-pane hidden"}
            >
              <ToolView
                title={tool.title}
                hint={tool.hint}
                baseArgs={tool.baseArgs}
                previewArgs={tool.previewArgs}
                onRunningChange={(r) =>
                  setRunningTools((prev) =>
                    prev[tool.id] === r ? prev : { ...prev, [tool.id]: r },
                  )
                }
              />
            </div>
          ) : null,
        )}

        <div className={tab === "tools" ? "tab-pane" : "tab-pane hidden"}>
          <Tools active={tab === "tools"} />
        </div>

        <div className={tab === "history" ? "tab-pane" : "tab-pane hidden"}>
          <History active={tab === "history"} />
        </div>

        <div className={tab === "settings" ? "tab-pane" : "tab-pane hidden"}>
          <Settings
            active={tab === "settings"}
            moInfo={moInfo}
            onRefreshMoInfo={loadMoInfo}
          />
        </div>
      </main>
    </div>
  );
}
