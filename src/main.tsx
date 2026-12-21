import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import Hud from "./views/Hud";
import ScreenCleanOverlay from "./views/ScreenCleanOverlay";
import "./styles.css";

const params = new URLSearchParams(window.location.search);
const isCleanScreen = params.has("clean_screen");
const isHud = params.has("hud");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isCleanScreen ? (
      <ScreenCleanOverlay
        screenIndex={Number(params.get("clean_screen") ?? 0)}
        initialLocked={params.get("locked") === "1"}
      />
    ) : isHud ? (
      <Hud />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
