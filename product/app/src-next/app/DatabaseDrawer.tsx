import { useCallback, useEffect, useState } from "react";
import { DatabasePanel, type DatabasePanelProps } from "@/features/database";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { isImeComposing } from "@/shared/keyboard";

export function useDatabaseDrawer() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>('[data-ol-action="toggle-database"]')
        ?.focus({ preventScroll: true });
    });
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeComposing(event)) return;
      const drawer = document.querySelector<HTMLElement>("[data-ol-database-drawer]");
      const target = event.target;
      const active = document.activeElement;
      const insideDrawer =
        Boolean(drawer) &&
        ((target instanceof Node && drawer!.contains(target)) ||
          (active instanceof Node && drawer!.contains(active)));
      if (insideDrawer) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close, open]);
  return { open, setOpen, close };
}

export interface DatabaseDrawerProps {
  readonly open: boolean;
  readonly label: string;
  readonly store: DatabasePanelProps["store"];
  readonly onPickDbFile?: DatabasePanelProps["onPickDbFile"];
  readonly onClose: () => void;
}

export function DatabaseDrawer({
  open,
  label,
  store,
  onPickDbFile,
  onClose,
}: DatabaseDrawerProps) {
  if (!open) return null;
  return (
    <ErrorBoundary scope="database-panel">
      <aside
        aria-label={label}
        data-ol-database-drawer="true"
        className="absolute inset-y-0 right-0 z-20 flex w-[min(760px,94vw)] flex-col border-l border-[var(--ol-line)] bg-[var(--ol-paper)] shadow-[var(--ol-shadow)]"
      >
        <DatabasePanel
          store={store}
          onPickDbFile={onPickDbFile}
          onClose={onClose}
          className="h-full min-h-0 flex-1"
        />
      </aside>
    </ErrorBoundary>
  );
}
