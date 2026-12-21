import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";

export type PtyTerminalHandle = {
  sendCtrlC: () => void;
  copyOutput: () => Promise<boolean>;
  focus: () => void;
};

type Props = {
  args: string[];
  sessionKey: string;
  autoFocus?: boolean;
  onExit?: () => void;
  onRunningChange?: (running: boolean) => void;
};

const PtyTerminal = forwardRef<PtyTerminalHandle, Props>(function PtyTerminal(
  { args, sessionKey, autoFocus = false, onExit, onRunningChange },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const onExitRef = useRef(onExit);
  const onRunningRef = useRef(onRunningChange);
  const argsRef = useRef(args);

  onExitRef.current = onExit;
  onRunningRef.current = onRunningChange;
  argsRef.current = args;

  useImperativeHandle(ref, () => ({
    sendCtrlC: () => {
      const id = sessionIdRef.current;
      if (id) {
        void invoke("pty_write", { id, data: "\x03" });
      }
    },
    copyOutput: async () => {
      const term = termRef.current;
      if (!term) return false;
      const buf = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i);
        if (line) lines.push(line.translateToString(true));
      }
      const text = lines.join("\n").trimEnd();
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    focus: () => {
      termRef.current?.focus();
    },
  }));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new XTerm({
      fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace',
      fontSize: 12,
      lineHeight: 1.35,
      cursorBlink: true,
      convertEol: true,
      theme: {
        background: "#0d0f12",
        foreground: "#d7dbe0",
        cursor: "#5eead4",
        selectionBackground: "#2a3340",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    termRef.current = term;

    const id = `${sessionKey}-${Date.now()}`;
    sessionIdRef.current = id;
    let disposed = false;

    const safeFit = () => {
      if (disposed || host.clientWidth <= 0 || host.clientHeight <= 0) return false;
      try {
        fit.fit();
        return true;
      } catch {
        return false;
      }
    };

    const unsubs: (() => void)[] = [];
    const track = (promise: Promise<() => void>) => {
      void promise.then((fn) => {
        if (disposed) {
          fn();
        } else {
          unsubs.push(fn);
        }
      });
    };

    track(
      listen<[string, string]>("pty:data", (ev) => {
        if (ev.payload[0] === id) term.write(ev.payload[1]);
      }),
    );
    track(
      listen<string>("pty:exit", (ev) => {
        if (ev.payload === id) {
          sessionIdRef.current = null;
          onRunningRef.current?.(false);
          term.writeln("\r\n[proses selesai]");
          onExitRef.current?.();
        }
      }),
    );

    const onData = term.onData((d) => {
      if (sessionIdRef.current === id) {
        void invoke("pty_write", { id, data: d });
      }
    });

    const start = async () => {
      safeFit();
      const cols = Math.max(40, term.cols || 80);
      const rows = Math.max(12, term.rows || 24);
      onRunningRef.current?.(true);
      try {
        await invoke("pty_start", {
          id,
          args: argsRef.current,
          cols,
          rows,
        });
        if (autoFocus && !disposed) {
          term.focus();
        }
      } catch (e) {
        sessionIdRef.current = null;
        onRunningRef.current?.(false);
        term.writeln(`\r\n[spawn error] ${String(e)}`);
      }
    };
    void start();

    const ro = new ResizeObserver(() => {
      if (safeFit() && sessionIdRef.current === id) {
        void invoke("pty_resize", { id, cols: term.cols, rows: term.rows });
      }
    });
    ro.observe(host);

    return () => {
      disposed = true;
      sessionIdRef.current = null;
      onRunningRef.current?.(false);
      ro.disconnect();
      onData.dispose();
      for (const fn of unsubs) fn();
      void invoke("pty_kill", { id });
      term.dispose();
      termRef.current = null;
    };
  }, [sessionKey, autoFocus]);

  return <div className="pty" ref={hostRef} />;
});

export default PtyTerminal;
