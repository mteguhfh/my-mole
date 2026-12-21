import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchAnalyze,
  formatBytes,
  homeDir,
  reveal,
  trashMany,
  type AnalyzeEntry,
} from "../lib/mo";

type SortKey = "size" | "name";

export default function Analyze() {
  const [home, setHome] = useState<string>("");
  const [path, setPath] = useState<string>("");
  const [inputPath, setInputPath] = useState<string>("");
  const [entries, setEntries] = useState<AnalyzeEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("size");
  const [sortDesc, setSortDesc] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<AnalyzeEntry[] | null>(null);
  const [working, setWorking] = useState(false);
  const reqIdRef = useRef(0);

  const load = useCallback(async (target: string) => {
    const clean = target.trim() || "/";
    const reqId = ++reqIdRef.current;
    setBusy(true);
    setErr(null);
    setSelected(new Set());
    try {
      const data = await fetchAnalyze(clean);
      if (reqId !== reqIdRef.current) return;
      const resolved = data.path ?? clean;
      setEntries(data.entries ?? []);
      setPath(resolved);
      setInputPath(resolved);
    } catch (e) {
      if (reqId !== reqIdRef.current) return;
      setErr(String(e));
      setEntries([]);
    } finally {
      if (reqId === reqIdRef.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void homeDir().then((h) => {
      setHome(h);
      void load(h);
    });
  }, [load]);

  const parent = path.replace(/\/[^/]+\/?$/, "") || "/";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pending && !working) {
        setPending(null);
        return;
      }
      if (e.key === "Backspace" && !pending) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (path && path !== "/") {
          e.preventDefault();
          void load(parent);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, working, path, parent, load]);

  const total = useMemo(() => entries.reduce((s, e) => s + e.size, 0), [entries]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
    return [...list].sort((a, b) => {
      const cmp = sortKey === "size" ? a.size - b.size : a.name.localeCompare(b.name);
      return sortDesc ? -cmp : cmp;
    });
  }, [entries, filter, sortKey, sortDesc]);

  const breadcrumbs = useMemo(() => {
    const parts = path.split("/").filter(Boolean);
    const crumbs: { label: string; full: string }[] = [{ label: "/", full: "/" }];
    let acc = "";
    for (const part of parts) {
      acc += `/${part}`;
      crumbs.push({ label: part, full: acc });
    }
    return crumbs;
  }, [path]);

  const quickPaths = useMemo(() => {
    if (!home) return [];
    return [
      { label: "Home", target: home },
      { label: "Downloads", target: `${home}/Downloads` },
      { label: "Caches", target: `${home}/Library/Caches` },
      { label: "Applications", target: "/Applications" },
      { label: "Volumes", target: "/Volumes" },
    ];
  }, [home]);

  const selectedEntries = useMemo(
    () => entries.filter((e) => selected.has(e.path)),
    [entries, selected],
  );
  const selectedTotal = useMemo(
    () => selectedEntries.reduce((s, e) => s + e.size, 0),
    [selectedEntries],
  );
  const allVisibleSelected =
    visible.length > 0 && visible.every((e) => selected.has(e.path));

  const toggleSelect = (p: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(visible.map((e) => e.path)));
    }
  };

  const confirmTrash = async () => {
    if (!pending || pending.length === 0) return;
    setWorking(true);
    setErr(null);
    try {
      await trashMany(pending.map((p) => p.path));
      setPending(null);
      await load(path);
    } catch (e) {
      setErr(String(e));
    } finally {
      setWorking(false);
    }
  };

  const pendingTotal = pending ? pending.reduce((s, e) => s + e.size, 0) : 0;

  return (
    <div className="pad stack">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div>
          <h1>Analyze</h1>
          <p className="muted small mono">{path || "—"}</p>
        </div>
        <div className="row gap">
          <button onClick={() => void load(parent)} disabled={busy || path === "/"}>
            Naik
          </button>
          <button onClick={() => void load(path)} disabled={busy || !path}>
            {busy ? "Memindai…" : "Muat ulang"}
          </button>
        </div>
      </header>

      {quickPaths.length > 0 && (
        <div className="row gap wrap quick-pills">
          {quickPaths.map((q) => (
            <button
              key={q.target}
              className={path === q.target ? "pill on" : "pill"}
              onClick={() => void load(q.target)}
              disabled={busy}
            >
              {q.label}
            </button>
          ))}
        </div>
      )}

      <div className="breadcrumbs">
        {breadcrumbs.map((c, idx) => (
          <span key={c.full} className="crumb-wrap">
            {idx > 0 && <span className="muted tiny">/</span>}
            <button
              className={idx === breadcrumbs.length - 1 ? "crumb current" : "crumb"}
              onClick={() => void load(c.full)}
              disabled={busy}
            >
              {c.label}
            </button>
          </span>
        ))}
      </div>

      <div className="row gap wrap">
        <input
          className="grow"
          value={inputPath}
          placeholder="/Users/..."
          onChange={(e) => setInputPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void load(inputPath)}
          spellCheck={false}
        />
        <input
          style={{ width: 170 }}
          value={filter}
          placeholder="Filter nama…"
          onChange={(e) => setFilter(e.target.value)}
          spellCheck={false}
        />
        <select
          className="select"
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
        >
          <option value="size">Ukuran</option>
          <option value="name">Nama</option>
        </select>
        <button onClick={() => setSortDesc((v) => !v)}>
          {sortKey === "size"
            ? sortDesc
              ? "Terbesar"
              : "Terkecil"
            : sortDesc
              ? "Z → A"
              : "A → Z"}
        </button>
      </div>

      {selectedEntries.length > 0 && (
        <div className="select-bar row between wrap gap">
          <span className="small">
            <strong>{selectedEntries.length}</strong> item dipilih (
            <span className="mono">{formatBytes(selectedTotal)}</span>)
          </span>
          <div className="row gap">
            <button className="ghost" onClick={() => setSelected(new Set())}>
              Batal pilih
            </button>
            <button className="danger" onClick={() => setPending(selectedEntries)}>
              Pindah ke Trash
            </button>
          </div>
        </div>
      )}

      {err && <div className="err">{err}</div>}

      <div className="list">
        <div className="list-head list-row-analyze">
          <input
            type="checkbox"
            checked={allVisibleSelected}
            onChange={toggleSelectAll}
            disabled={visible.length === 0}
            title="Pilih semua"
          />
          <span>
            {visible.length}
            {filter ? ` / ${entries.length}` : ""} entri
          </span>
          <span className="mono" style={{ textAlign: "right" }}>
            {formatBytes(total)}
          </span>
          <span />
        </div>
        {visible.map((e) => {
          const pct = total > 0 ? (e.size / total) * 100 : 0;
          const checked = selected.has(e.path);
          return (
            <div className={`list-row list-row-analyze${checked ? " selected" : ""}`} key={e.path}>
              <input type="checkbox" checked={checked} onChange={() => toggleSelect(e.path)} />
              <div className="entry-cell">
                <div
                  className="entry-bg"
                  style={{ width: `${Math.min(100, Math.max(0.5, pct))}%` }}
                />
                <button
                  className="list-name entry-name"
                  onClick={() => e.is_dir && void load(e.path)}
                  disabled={!e.is_dir}
                  title={e.path}
                >
                  <span className="ico">{e.is_dir ? "▸" : "·"}</span>
                  {e.name}
                </button>
              </div>
              <div className="size-col">
                <span className="mono size">{formatBytes(e.size)}</span>
                <span className="mono tiny muted">{pct >= 0.1 ? `${pct.toFixed(0)}%` : ""}</span>
              </div>
              <div className="row gap">
                <button className="ghost" onClick={() => void reveal(e.path)}>
                  Finder
                </button>
                <button className="ghost danger" onClick={() => setPending([e])}>
                  Trash
                </button>
              </div>
            </div>
          );
        })}
        {!busy && visible.length === 0 && !err && (
          <div className="pad muted">{filter ? "Tidak ada yang cocok." : "Kosong."}</div>
        )}
      </div>

      {pending && (
        <div className="overlay" onClick={() => !working && setPending(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>
              Pindahkan {pending.length === 1 ? "item" : `${pending.length} item`} ke Trash?
            </h2>
            <div className="modal-list">
              {pending.slice(0, 8).map((item) => (
                <p className="mono small break" key={item.path}>
                  {item.path}
                </p>
              ))}
              {pending.length > 8 && (
                <p className="muted tiny">… dan {pending.length - 8} item lainnya.</p>
              )}
            </div>
            <div className="row between modal-meta">
              <span className="muted small">
                {pending.length === 1 ? (pending[0].is_dir ? "Folder" : "File") : `${pending.length} item`}
              </span>
              <span className="mono small">{formatBytes(pendingTotal)}</span>
            </div>
            <p className="muted tiny">
              Masuk Trash, masih bisa dikembalikan. Bisa diminta sudo untuk path sistem.
            </p>
            <div className="row gap end">
              <button onClick={() => setPending(null)} disabled={working}>
                Batal
              </button>
              <button className="danger" onClick={() => void confirmTrash()} disabled={working}>
                {working ? "Memindahkan…" : "Pindah ke Trash"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
