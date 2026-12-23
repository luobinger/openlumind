/**
 * 设置页文件选择器的宿主适配：只把真实 Tauri 文件对话框接到扩展和数据库入口。
 * 取消由调用方按 null 处理，不在这一层伪造路径或成功状态。
 */

import { useMemo } from "react";
import { openFileDialog } from "@/core/ipc";
import type { TranslateParams } from "@/shared/i18n";

export interface AppFilePickersOptions {
  readonly isTauriRuntime: boolean;
  readonly t: (key: string, params?: TranslateParams) => string;
}

export function useAppFilePickers(options: AppFilePickersOptions) {
  const { isTauriRuntime, t } = options;
  const handlePickExtensionZip = useMemo(
    () =>
      isTauriRuntime
        ? () =>
            openFileDialog({
              title: t("app.chooseExtensionZip"),
              filters: [
                { name: t("app.extensionZipLabel"), extensions: ["zip"] },
              ],
            })
        : undefined,
    [isTauriRuntime, t],
  );
  const handlePickDbFile = useMemo(
    () =>
      isTauriRuntime
        ? () =>
            openFileDialog({
              title: t("app.chooseSqlite"),
              filters: [
                {
                  name: t("app.sqliteLabel"),
                  extensions: ["sqlite", "sqlite3", "db"],
                },
              ],
            })
        : undefined,
    [isTauriRuntime, t],
  );
  return { handlePickExtensionZip, handlePickDbFile };
}
