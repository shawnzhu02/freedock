import { useEffect, useLayoutEffect, useRef } from "react";
import { useKept } from "../lib/kept";
import { invoke } from "@tauri-apps/api/core";
import { AppIcon } from "../widgets/Apps";
import { arrowKeys, Icon, Item } from "./menu";

type Win = { hwnd: number; title: string; active: boolean; minimized: boolean };
type App = { key: string; name: string; pinned: boolean; icon: string | null; windows: Win[] };

/** An app's right-click menu: its windows (click to switch, x to close), New window, Pin or Unpin,
 *  and Close window(s). Closing asks the window to close, so apps can still ask to save. */
export default function AppMenu({ appKey, opened }: { appKey: string; opened: number }) {
  const [app, setApp] = useKept<App | null | undefined>(`appmenu.${appKey}`, undefined);
  // apps_list is slow and answers can come back out of order: when the pointer has moved on to
  // another app, an answer for the previous one must not land here.
  const latest = useRef(appKey);
  latest.current = appKey;
  const load = () =>
    invoke<App[]>("apps_list")
      .then((l) => latest.current === appKey && setApp(l.find((a) => a.key === appKey) ?? null))
      .catch(() => latest.current === appKey && setApp(null));
  useEffect(() => {
    load();
  }, [appKey, opened]);
  // Focus the menu itself, so the arrow keys work straight away without a row looking preselected.
  const menu = useRef<HTMLDivElement>(null);
  const shown = !!app;
  useLayoutEffect(() => {
    menu.current?.focus();
  }, [shown, appKey, opened]);
  if (app === undefined) return <div className="view" />;
  if (app === null) return <div className="view"><p className="empty center">That app has closed.</p></div>;
  const done = () => invoke("popup_close");
  const closeAll = () => {
    app.windows.forEach((w) => invoke("app_window", { hwnd: w.hwnd, action: "close" }));
    done();
  };
  return (
    <div ref={menu} tabIndex={-1} className="view appmenu" role="menu" aria-label={app.name} onKeyDown={arrowKeys}>
      <header>
        <AppIcon src={app.icon} name={app.name} />
        <span className="amname">
          <b>{app.name}</b>
          <small>{app.windows.length === 0 ? "Not open" : app.windows.length === 1 ? "1 window" : `${app.windows.length} windows`}</small>
        </span>
      </header>
      {app.windows.length > 0 && (
        <div className="amwins" role="group" aria-label="Windows">
          {app.windows.map((w) => (
            <div className={`amwin${w.active ? " on" : ""}`} key={w.hwnd}>
              <button
                className="amtitle"
                role="menuitem"
                title={w.title}
                onClick={() => {
                  invoke("app_window", { hwnd: w.hwnd, action: "focus" });
                  done();
                }}
              >
                <Icon name="window" />
                <span>{w.title || app.name}</span>
                {w.minimized && <small>minimized</small>}
              </button>
              <button
                className="amx"
                title="Close this window"
                aria-label={`Close ${w.title || app.name}`}
                onClick={() => {
                  invoke("app_window", { hwnd: w.hwnd, action: "close" });
                  setTimeout(load, 400);
                }}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="amacts">
        <Item icon="plus" onClick={() => invoke("app_launch", { key: app.key }).then(done)}>New window</Item>
        <Item icon={app.pinned ? "unpin" : "pin"} onClick={() => invoke("app_pin", { key: app.key, on: !app.pinned }).then(done).catch(() => {})}>
          {app.pinned ? "Unpin from dock" : "Pin to dock"}
        </Item>
        {app.windows.length > 0 && (
          <>
            <hr />
            <Item icon="close" danger onClick={closeAll}>{app.windows.length > 1 ? `Close all ${app.windows.length} windows` : "Close window"}</Item>
          </>
        )}
      </div>
    </div>
  );
}
