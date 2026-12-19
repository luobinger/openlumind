import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  DEFAULT_READING_DIALOG_PREFERENCES,
  READING_DIALOG_CODE_THEMES,
  READING_DIALOG_DENSITY_PRESETS,
  READING_DIALOG_FONTS,
  READING_DIALOG_GAPS,
  READING_DIALOG_LEADINGS,
  READING_DIALOG_PALETTES,
  READING_DIALOG_SIZES,
  READING_DIALOG_WIDTHS,
  applyReadingDialogDensity,
  readReadingDialogPreferences,
  resolveReadingDialogDensity,
  saveReadingDialogPreferences,
  type ReadingDialogCodeTheme,
  type ReadingDialogDensityPreset,
  type ReadingDialogFont,
  type ReadingDialogGap,
  type ReadingDialogLeading,
  type ReadingDialogPalette,
  type ReadingDialogPreferences,
  type ReadingDialogSize,
  type ReadingDialogWidth,
} from "./readingPreferences";

export interface ReadingDialogProps {
  readonly onClose: () => void;
}

function stopDialogKeyPropagation(event: KeyboardEvent<HTMLDialogElement>): void {
  event.stopPropagation();
}

export function ReadingDialog({ onClose }: ReadingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closeNotifiedRef = useRef(false);
  const [preferences, setPreferences] = useState<ReadingDialogPreferences>(() =>
    readReadingDialogPreferences(),
  );
  const [status, setStatus] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const active = document.activeElement;
    openerRef.current = active instanceof HTMLElement ? active : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    }
    dialog.querySelector<HTMLSelectElement>("select")?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) {
        dialog.close();
      }
      const opener = openerRef.current;
      if (opener?.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  const updatePreferences = (next: ReadingDialogPreferences) => {
    const saved = saveReadingDialogPreferences(next);
    setPreferences(saved.preferences);
    setStatus(saved.status);
  };

  const closeDialog = () => {
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === "function") {
      dialog.close();
    }
    if (!closeNotifiedRef.current) {
      closeNotifiedRef.current = true;
      onClose();
    }
  };

  const handleNativeClose = () => {
    if (closeNotifiedRef.current) {
      return;
    }
    closeNotifiedRef.current = true;
    onClose();
  };

  const density = resolveReadingDialogDensity(preferences);

  return (
    <dialog
      ref={dialogRef}
      id="ol-reading"
      aria-labelledby="ol-reading-title"
      onClose={handleNativeClose}
      onCancel={(event) => {
        event.preventDefault();
        closeDialog();
      }}
      onKeyDown={stopDialogKeyPropagation}
    >
      <header>
        <h2 id="ol-reading-title">阅读设置</h2>
        <span>IDE 和 Agent 共用</span>
      </header>
      <div className="ol-reading-layout">
        <div className="ol-reading-fields">
          <label>
            正文字体
            <select
              name="font"
              value={preferences.font}
              onChange={(event) =>
                updatePreferences({
                  ...preferences,
                  font: event.target.value as ReadingDialogFont,
                })
              }
            >
              {READING_DIALOG_FONTS.map((font) => (
                <option key={font} value={font}>{font}</option>
              ))}
            </select>
          </label>
          <label>
            字号
            <select
              name="size"
              value={preferences.size}
              onChange={(event) =>
                updatePreferences({
                  ...preferences,
                  size: Number(event.target.value) as ReadingDialogSize,
                })
              }
            >
              {READING_DIALOG_SIZES.map((size) => (
                <option key={size} value={size}>{size} px</option>
              ))}
            </select>
          </label>
          <label>
            阅读密度
            <select
              name="density"
              value={density}
              onChange={(event) => {
                const preset = event.target.value as ReadingDialogDensityPreset;
                if (READING_DIALOG_DENSITY_PRESETS.includes(preset)) {
                  updatePreferences(applyReadingDialogDensity(preferences, preset));
                }
              }}
            >
              {READING_DIALOG_DENSITY_PRESETS.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
              <option value="自定义" disabled>自定义</option>
            </select>
          </label>
          <label>
            阅读宽度
            <select
              name="width"
              value={preferences.width}
              onChange={(event) =>
                updatePreferences({
                  ...preferences,
                  width: Number(event.target.value) as ReadingDialogWidth,
                })
              }
            >
              {READING_DIALOG_WIDTHS.map((width) => (
                <option key={width} value={width}>{width} 字</option>
              ))}
            </select>
          </label>
          <label>
            行距
            <select
              name="leading"
              value={preferences.leading}
              onChange={(event) =>
                updatePreferences({
                  ...preferences,
                  leading: Number(event.target.value) as ReadingDialogLeading,
                })
              }
            >
              {READING_DIALOG_LEADINGS.map((leading) => (
                <option key={leading} value={leading}>
                  {Number.isInteger(leading) ? leading : leading.toFixed(1)} 倍
                </option>
              ))}
            </select>
          </label>
          <label>
            段间距
            <select
              name="gap"
              value={preferences.gap}
              onChange={(event) =>
                updatePreferences({
                  ...preferences,
                  gap: Number(event.target.value) as ReadingDialogGap,
                })
              }
            >
              {READING_DIALOG_GAPS.map((gap) => (
                <option key={gap} value={gap}>{gap} px</option>
              ))}
            </select>
          </label>
          <label>
            正文配色
            <select
              name="palette"
              value={preferences.palette}
              onChange={(event) =>
                updatePreferences({
                  ...preferences,
                  palette: event.target.value as ReadingDialogPalette,
                })
              }
            >
              {READING_DIALOG_PALETTES.map((palette) => (
                <option key={palette} value={palette}>{palette}</option>
              ))}
            </select>
          </label>
          <label>
            代码主题
            <select
              name="code"
              value={preferences.code}
              onChange={(event) =>
                updatePreferences({
                  ...preferences,
                  code: event.target.value as ReadingDialogCodeTheme,
                })
              }
            >
              {READING_DIALOG_CODE_THEMES.map((code) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
          </label>
        </div>
        <section className="ol-reading-preview" aria-label="排版示例">
          <div className="ol-reading-preview-label">实时预览 · 示例</div>
          <div className="msg assistant">
            <div className="msg__body">
              <div className="agent-seg">
                <h1>泵站流量复测</h1>
                <p>
                  复测结果：出口压力相同时，第二次流量降低了{" "}
                  <strong>6.7%</strong>，两次油温相差 8 °C。
                </p>
                <h2>如何排除温度影响</h2>
                <p data-ol-heading=""><strong>复测顺序</strong></p>
                <p>
                  先统一测试条件，再比较不同油温下的流量，
                  <mark>关键结论</mark>需结合{" "}
                  <a href="#" onClick={(event) => event.preventDefault()}>测试记录</a>{" "}
                  判断，<em>温升影响</em>不可忽略，<u>复测顺序</u>须保持一致，
                  <strong><em>核心假设</em></strong>要写明。
                </p>
                <ul>
                  <li data-ol-lead="">
                    <strong>转速校验</strong>（精度 ±0.2%）：两次均稳定在相同转速。
                  </li>
                  <li data-ol-lead="">
                    <strong>油温：</strong>待温度稳定后记录流量。
                  </li>
                </ul>
                <blockquote>仅凭两次流量差，不能判定泵已磨损。</blockquote>
                <div className="md-table">
                  <table>
                    <thead>
                      <tr>
                        <th>工况</th>
                        <th align="right">温度</th>
                        <th align="right">流量</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>初测</td>
                        <td align="right">32 °C</td>
                        <td align="right">60 L/min</td>
                      </tr>
                      <tr>
                        <td>复测</td>
                        <td align="right">40 °C</td>
                        <td align="right">56 L/min</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p>可用 <code>ΔQ = Q₂ − Q₁</code> 复算差值。</p>
                <pre><code>ΔQ = Q₂ − Q₁</code></pre>
              </div>
            </div>
          </div>
        </section>
      </div>
      <footer>
        <button
          type="button"
          onClick={() => updatePreferences(DEFAULT_READING_DIALOG_PREFERENCES)}
        >
          恢复默认
        </button>
        <span role="status">{status}</span>
        <button type="button" onClick={closeDialog}>完成</button>
      </footer>
    </dialog>
  );
}
