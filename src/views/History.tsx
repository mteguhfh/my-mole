import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchHistory,
  formatBytes,
  openFile,
  reveal,
  summarizeHistory,
  type HistoryPayload,
  type HistorySession,
} from "../lib/mo";

type Filter = "all" | "clean" | "uninstall" | "optimize" | "purge" | "dry-run";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Semua" },
  { id: "clean", label: "Clean" },
  { id: "uninstall", label: "Uninstall" },
  { id: "optimize", label: "Optimize" },
  { id: "purge", label: "Purge" },
  { id: "dry-run", label: "Dry-run" },
];

function formatActions(s: HistorySession): string {
  const a = s.actions;
  if (!a) return "—";
  const parts: string[] = [];
  if (a.removed) parts.push(`${a.removed} dihapus`);
  if (a.trashed) parts.push(`${a.trashed} trash`);
  if (a.rebuilt) parts.push(`${a.rebuilt} rebuild`);
  if (a.skipped) parts.push(`${a.skipped} dilewati`);
  if (a.failed) parts.push(`${a.failed} gagal`);
  if (a.other) parts.push(`${a.other} lain`);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

type Props = {
  active: boolean;
};

export default function History({ active }: Props) {
  const [hist, setHist] = useState<HistoryPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      setHist(await fetchHistory());
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const summary = useMemo(() => summarizeHistory(hist), [hist]);

  const sessions = useMemo(() => {
    const list = hist?.sessions ?? [];
    if (filter === "all") return list;
    if (filter === "dry-run") return list.filter((s) => s.command.includes("dry-run"));
    return list.filter((s) => s.command === filter);
  }, [hist, filter]);

  const logs = hist?.logs;

  return (
    <div className="pad stack">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div>
          <h1>History</h1>
          <p className="muted small">Riwayat sesi pembersihan, uninstall, dan optimasi dari Mole.</p>
        </div>
        <div className="row gap wrap">
          {logs?.operations && (
            <button onClick={() => void openFile(logs.operations!)}>Buka operations.log</button>
          )}
          {logs?.deletions && (
            <button onClick={() => void openFile(logs.deletions!)}>Buka deletions.log</button>
          )}
          <button onClick={() => void load()} disabled={busy}>
            {busy ? "Memuat…" : "Muat ulang"}
          </button>
        </div>
      </header>

      {err && <div className="err">{err}</div>}

      <section className="grid stats-grid">
        <div className="card">
          <span className="label">Total dibersihkan</span>
          <span className="stat-num">{formatBytes(summary.cleanedBytes)}</span>
        </div>
        <div className="card">
          <span className="label">Sesi Clean</span>
          <span className="stat-num">{summary.cleanCount}</span>
        </div>
        <div className="card">
          <span className="label">Uninstall</span>
          <span className="stat-num">{summary.uninstalledCount}</span>
        </div>
        <div className="card">
          <span className="label">Optimize</span>
          <span className="stat-num">{summary.optimizedCount}</span>
        </div>
        <div className="card">
          <span className="label">Purge</span>
          <span className="stat-num">{summary.purgeCount}</span>
        </div>
      </section>

      <div className="row between wrap gap">
        <div className="row gap wrap quick-pills">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={filter === f.id ? "pill on" : "pill"}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        {logs?.operations && (
          <button className="ghost" onClick={() => void reveal(logs.operations!)}>
            Tampilkan folder log di Finder
          </button>
        )}
      </div>

      <div className="list">
        <div className="list-head hist-row">
          <span>Perintah</span>
          <span>Waktu</span>
          <span style={{ textAlign: "right" }}>Item</span>
          <span style={{ textAlign: "right" }}>Ukuran</span>
          <span>Ringkasan</span>
        </div>
        {sessions.map((s, idx) => {
          const isDry = s.command.includes("dry-run");
          const hasFail = (s.failed_tasks ?? 0) > 0 || (s.actions?.failed ?? 0) > 0;
          return (
            <div className="hist-row hist-item" key={s.run_id ?? `${s.command}-${s.started_at}-${idx}`}>
              <div>
                <span className={`badge${isDry ? " dry" : hasFail ? " fail" : " live"}`}>
                  {s.command}
                </span>
              </div>
              <span className="mono tiny muted">{s.started_at}</span>
              <span className="mono small" style={{ textAlign: "right" }}>
                {s.items}
              </span>
              <span className="mono small" style={{ textAlign: "right" }}>
                {s.size || "0B"}
              </span>
              <div className="row gap wrap">
                <span className="tiny muted">{formatActions(s)}</span>
                {hasFail && (
                  <span className="badge fail">
                    {s.failed_tasks ?? s.actions?.failed} gagal
                  </span>
                )}
              </div>
            </div>
          );
        })}
        {!busy && sessions.length === 0 && (
          <div className="pad muted">Belum ada riwayat untuk filter ini.</div>
        )}
      </div>
    </div>
  );
}
