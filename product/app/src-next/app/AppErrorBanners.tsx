export interface AppErrorBannersProps {
  readonly dropError: string | null;
  readonly notificationError: string | null;
  readonly sessionError: string | null;
  readonly onDismissDrop: () => void;
  readonly onDismissNotification: () => void;
  readonly onDismissSession: () => void;
}

export function AppErrorBanners({
  dropError,
  notificationError,
  sessionError,
  onDismissDrop,
  onDismissNotification,
  onDismissSession,
}: AppErrorBannersProps) {
  return (
    <>
      {dropError && (
        <div role="alert" className="flex items-center gap-3 bg-[var(--ol-danger-bg)] px-4 py-2 text-xs text-[var(--ol-danger)]">
          <span className="max-h-20 flex-1 overflow-auto break-all">{dropError}</span>
          <button type="button" onClick={onDismissDrop}>关闭</button>
        </div>
      )}
      {notificationError && (
        <div role="alert" className="flex items-center gap-3 bg-[var(--ol-danger-bg)] px-4 py-2 text-xs text-[var(--ol-danger)]">
          <span className="max-h-20 flex-1 overflow-auto break-all">{notificationError}</span>
          <button type="button" onClick={onDismissNotification}>关闭</button>
        </div>
      )}
      {sessionError && (
        <div role="alert" className="flex items-center gap-3 bg-[var(--ol-danger-bg)] px-4 py-2 text-xs text-[var(--ol-danger)]">
          <span className="max-h-20 flex-1 overflow-auto break-all">{sessionError}</span>
          <button type="button" onClick={onDismissSession}>关闭</button>
        </div>
      )}
    </>
  );
}
