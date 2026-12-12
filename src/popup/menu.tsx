import { useEffect, useRef, type KeyboardEvent as ReactKey, type ReactNode } from "react";

// The pieces every right-click menu shares: line icons, rows, and keyboard handling.

const PATHS = {
  open: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  admin: "M12 3l8 3v6c0 4.5-3.4 7.7-8 9-4.6-1.3-8-4.5-8-9V6z",
  pin: "M9 4h6l-1 6 4 3v2H6v-2l4-3zM12 15v6",
  unpin: "M9 4h6l-1 6 4 3v2H6v-2l4-3zM12 15v6M4 4l16 16",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  plus: "M5 5h14v14H5zM12 9v6M9 12h6",
  close: "M6 6l12 12M18 6L6 18",
  window: "M4 6h16v13H4zM4 10h16",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  sleep: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  signout: "M14 4H5v16h9M10 12h10M17 8l4 4-4 4",
  restart: "M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4",
  power: "M12 3v9M7 6.5a8 8 0 1 0 10 0",
  gear: "M10.3 3h3.4l.5 2.4 1.6.9 2.3-.8 1.7 3-1.8 1.6v1.8l1.8 1.6-1.7 3-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8-1.7-3L6 11.9v-1.8L4.2 8.5l1.7-3 2.3.8 1.6-.9zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  folder: "M3 6h6l2 2h10v11H3z",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5",
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Item({ icon, danger, onClick, children }: { icon: IconName; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="menuitem" className={`mi${danger ? " danger" : ""}`} onClick={onClick} onMouseEnter={(e) => e.currentTarget.focus()}>
      <Icon name={icon} />
      <span>{children}</span>
    </button>
  );
}

/** Up, Down, Home and End move between a menu's buttons. */
export function arrowKeys(e: ReactKey<HTMLElement>) {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to =
    e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? (at < 0 ? -1 : at - 1) : e.key === "Home" ? 0 : e.key === "End" ? -1 : null;
  if (to === null || !items.length) return;
  e.preventDefault();
  items[(to + items.length) % items.length].focus();
}

/** A menu floating over a flyout. A click or right-click outside it, or Esc, closes only the menu. */
export function FloatingMenu({ onClose, className, style, label, children }: { onClose: () => void; className?: string; style?: React.CSSProperties; label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    // Capture, so the flyout's own Esc (which closes the whole flyout) never hears it.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("keydown", esc, true);
      if (before?.isConnected) before.focus();
    };
  }, []);
  return (
    <>
      <div
        className="ctxback"
        onClick={(e) => (e.stopPropagation(), onClose())}
        onContextMenu={(e) => (e.preventDefault(), onClose())}
        onWheel={onClose}
      />
      <div ref={box} tabIndex={-1} className={`ctx ${className ?? ""}`} role="menu" aria-label={label} style={style} onKeyDown={arrowKeys}>
        {children}
      </div>
    </>
  );
}
