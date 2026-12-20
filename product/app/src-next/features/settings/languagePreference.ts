/**
 * 软件语言偏好提交流程（纯 TS，端口化便于单测真实调用链）。
 *
 * 顺序要求：
 * 1) 先同步应用界面语言（`<html lang>`、内存 store、localStorage `openlumind.locale`），
 *    不等宿主 IPC；否则用户切换后要等一次往返才看到界面变化。
 * 2) 再把语言写进通用设置偏好（现有 `openlumind.general.v1` 链路，不重写偏好文件结构）。
 * 3) 桌面端再异步写宿主 `ui_language_save`；宿主同步失败只报错，不回滚已生效的界面语言。
 */
import { normalizeUiLanguage, type UiLanguage } from "./settingsPrefs";

export interface CommitUiLanguageDeps {
  readonly applyLocale: (language: UiLanguage) => void;
  readonly persistGeneral: (patch: { language: UiLanguage }) => void;
  readonly saveHost?: (language: UiLanguage) => Promise<unknown>;
}

export interface CommitUiLanguageResult {
  readonly language: UiLanguage;
  readonly hostError?: string;
}

export async function commitUiLanguagePreference(
  language: string,
  deps: CommitUiLanguageDeps,
): Promise<CommitUiLanguageResult> {
  const normalized = normalizeUiLanguage(language);
  deps.applyLocale(normalized);
  deps.persistGeneral({ language: normalized });
  if (!deps.saveHost) {
    return { language: normalized };
  }
  try {
    await deps.saveHost(normalized);
    return { language: normalized };
  } catch (error) {
    return {
      language: normalized,
      hostError: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 解析宿主 `ui_language_read` 返回对象；无效/空值返回 null，交给本地偏好。 */
export function readHostUiLanguage(raw: unknown): UiLanguage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const value = (raw as { language?: unknown }).language;
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }
  return normalizeUiLanguage(value);
}
