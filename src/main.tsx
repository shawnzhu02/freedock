import React from "react";
import ReactDOM from "react-dom/client";

// One page, three windows: the dock, the settings panel (#settings) and the agents' popup (#ask).
// Each loads only its own stylesheet.
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/figtree/wght.css";
import "@fontsource-variable/manrope/wght.css";
import "@fontsource-variable/dm-sans/wght.css";
import { fontDef } from "./lib/fonts";
import { getSettings, onSettings, type Settings } from "./settings";

// The chosen font, for every window: the stylesheets read --font.
const useFont = (s: Settings) => document.documentElement.style.setProperty("--font", fontDef(s.font).family);
getSettings().then(useFont).catch(() => {});
onSettings(useFont).catch(() => {});

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

async function mount() {
  if (location.hash === "#ask") {
    await import("./popup/popup.css");
    const { default: Popup } = await import("./popup/Popup");
    root.render(
      <React.StrictMode>
        <Popup />
      </React.StrictMode>,
    );
    return;
  }
  if (location.hash === "#settings") {
    await import("./settings/panel.css");
    const { default: Panel } = await import("./settings/Panel");
    root.render(
      <React.StrictMode>
        <Panel />
      </React.StrictMode>,
    );
    return;
  }
  await import("./dock.css");
  const { default: Dock } = await import("./Dock");
  root.render(
    <React.StrictMode>
      <Dock />
    </React.StrictMode>,
  );
}

mount();
