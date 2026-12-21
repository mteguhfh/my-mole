import { useRef, useState } from "react";
import PtyTerminal, { type PtyTerminalHandle } from "../components/PtyTerminal";

type Props = {
  title: string;
  hint: string;
  baseArgs: string[];
  previewArgs: string[];
  onRunningChange?: (running: boolean) => void;
};

export default function ToolView({ title, hint, baseArgs, previewArgs, onRunningChange }: Props) {
  const [mode, setMode] = useState<"preview" | "run">("preview");
  const [debug, setDebug] = useState(false);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nonce, setNonce] = useState(0);
  const termRef = useRef<PtyTerminalHandle>(null);

  const args = [...(mode === "preview" ? previewArgs : baseArgs), ...(debug ? ["--debug"] : [])];

  const handleRunning = (r: boolean) => {
    setRunning(r);
    onRunningChange?.(r);
  };

  const handleCopy = async () => {
    const ok = await termRef.current?.copyOutput();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="pad stack fill">
      <header className="row between wrap gap" data-tauri-drag-region>
        <div>
          <h1>{title}</h1>
          <p className="muted small">{hint}</p>
        </div>
        <div className="row gap wrap">
          <div className="seg">
            <button
              className={mode === "preview" ? "on" : ""}
              onClick={() => {
                setMode("preview");
                setNonce((n) => n + 1);
              }}
            >
              Preview
            </button>
            <button
              className={mode === "run" ? "run-on" : ""}
              onClick={() => {
                setMode("run");
                setNonce((n) => n + 1);
              }}
            >
              Jalankan
            </button>
          </div>
          <button
            className={debug ? "toggle-on" : ""}
            onClick={() => {
              setDebug((d) => !d);
              setNonce((n) => n + 1);
            }}
            title="Sertakan flag --debug"
          >
            Debug
          </button>
          <button
            className="danger"
            disabled={!running}
            onClick={() => termRef.current?.sendCtrlC()}
          >
            Hentikan
          </button>
          <button onClick={() => void handleCopy()}>{copied ? "Tersalin" : "Salin"}</button>
          <button onClick={() => setNonce((n) => n + 1)}>Ulangi</button>
        </div>
      </header>

      <div className="term-wrap">
        <PtyTerminal
          ref={termRef}
          key={`${mode}-${debug ? 1 : 0}-${nonce}`}
          sessionKey={`${title}-${mode}-${debug ? "d" : "n"}-${nonce}`}
          args={args}
          autoFocus={mode === "run"}
          onRunningChange={handleRunning}
        />
      </div>

      <div className="row between small muted">
        <span>
          {mode === "preview"
            ? "Mode preview: tidak ada yang dihapus. Pindah ke Jalankan kalau daftar sudah oke."
            : "Mode jalankan: konfirmasi di terminal. Sebagian item butuh sudo."}
        </span>
        <span className="mono tiny">
          mo {args.join(" ")}
          {running ? " · berjalan" : ""}
        </span>
      </div>
    </div>
  );
}
