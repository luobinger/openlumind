/**
 * English messages for the Appearance settings tab (split from messages.en-US.ts
 * to keep the main catalog under the file-size guard).
 */
import type { MessageKey } from "./messages.zh-CN";

export const enUSAppearance = {
  "appearance.description":
    "Choose the app's light or dark appearance from the thumbnails; clicking applies it to the whole IDE immediately.",
  "appearance.section.reading": "Reading typography",
  "appearance.section.layout": "Interface mode",
  "appearance.section.companion": "Desktop companion",
  "appearance.section.appIcon": "App icon",
  "appearance.section.skin": "App skin",
  "appearance.theme.light": "Light",
  "appearance.theme.dark": "Dark",
  "appearance.bodyFontSize.label": "Body font size",
  "appearance.bodyFontSize.hint":
    "Font size for chat body text and AI replies (14–20 px).",
  "appearance.readingSettings.label": "Reading settings",
  "appearance.readingSettings.hint":
    "Body font, reading density, width, line height, paragraph spacing, palette, and code theme.",
  "appearance.readingSettings.button": "Reading settings · {font} · {size} px",
  "appearance.step.decrease": "Decrease {label}",
  "appearance.step.increase": "Increase {label}",
  "appearance.step.valueAria": "{label} ({unit})",
  "appearance.step.valueAriaPlain": "{label}",
  "appearance.layout.label": "Layout",
  "appearance.layout.hint":
    "Editor arranges files, editor, and assistant side by side; Agent centers the conversation and opens files and terminal on demand.",
  "appearance.layout.option.ide.label": "Editor",
  "appearance.layout.option.ide.description":
    "Files, editor, and assistant side by side",
  "appearance.layout.option.desktop.label": "Agent",
  "appearance.layout.option.desktop.description":
    "Conversation first; files and terminal open on demand",
  "appearance.newLook.label": "New look",
  "appearance.newLook.hint":
    "This version uses the new workbench; switching to the previous version is not supported yet.",
  "appearance.newLook.badge": "Fixed on",
  "appearance.uiZoom.label": "Interface zoom",
  "appearance.uiZoom.hint":
    "Scales all interface content up or down and applies immediately when selected.",
  "appearance.openingAnimation.label": "Opening animation",
  "appearance.openingAnimation.hint":
    "Playing an animation on first launch is not supported yet.",
  "appearance.replayIntro.label": "Replay intro",
  "appearance.replayIntro.hint":
    "Replaying the layout tour and opening animation is not supported yet.",
  "appearance.companion.show.label": "Show desktop companion",
  "appearance.companion.show.hint": "This version has no desktop pet.",
  "appearance.companion.workshop.label": "Desktop companion workshop",
  "appearance.companion.workshop.hint":
    "Switching characters and independent desktop display are not supported yet.",
  "appearance.companion.weather.label": "Weather",
  "appearance.companion.weather.hint": "Weather linkage is not supported yet.",
  "appearance.companion.reminders.label": "Reminders",
  "appearance.companion.reminders.hint":
    "Custom reminder actions are not supported yet.",
  "appearance.appIcon.label": "App icon",
  "appearance.appIcon.hint":
    "Currently uses the OpenLumind icon; customization is not supported yet.",
  "appearance.skin.label": "Custom app skin",
  "appearance.skin.hint":
    "Custom backgrounds and transparency are not supported yet.",
  "appearance.followSystem.label": "Follow system",
  "appearance.followSystem.hintSystem":
    "Appearance currently follows the system.",
  "appearance.followSystem.hintManual":
    "Currently using the manually selected appearance.",
  "appearance.windowMaterial.label": "Window material",
  "appearance.windowMaterial.hint":
    "Determined by the current platform and transparency settings.",
  "appearance.windowMaterial.native": "Native transparent material",
  "appearance.windowMaterial.solid": "Solid background mode",
  "appearance.readingDialog.title": "Reading settings",
  "appearance.readingDialog.subtitle": "Shared by IDE and Agent",
  "appearance.readingDialog.reset": "Reset to defaults",
  "appearance.readingDialog.done": "Done",
  "appearance.field.font": "Body font",
  "appearance.field.size": "Font size",
  "appearance.field.density": "Reading density",
  "appearance.field.width": "Reading width",
  "appearance.field.leading": "Line height",
  "appearance.field.gap": "Paragraph spacing",
  "appearance.field.palette": "Text palette",
  "appearance.field.codeTheme": "Code theme",
  "appearance.suffix.px": " px",
  "appearance.suffix.width": " chars",
  "appearance.suffix.leading": "×",
  "appearance.density.compact": "Compact",
  "appearance.density.standard": "Standard",
  "appearance.density.comfortable": "Comfortable",
  "appearance.density.custom": "Custom",
  "appearance.font.system": "System sans-serif",
  "appearance.font.songti": "Songti serif",
  "appearance.font.kaiti": "Kaiti serif",
  "appearance.palette.rose": "Pine Smoke Rose",
  "appearance.palette.teal": "Misty Teal",
  "appearance.palette.caramel": "Cashmere Caramel",
  "appearance.palette.mono": "Monochrome",
  "appearance.codeTheme.follow": "Follow interface",
  "appearance.codeTheme.porcelain": "Porcelain White",
  "appearance.codeTheme.graphite": "Graphite",
  "appearance.preview.aria": "Typography sample",
  "appearance.preview.label": "Live preview · Sample",
  "appearance.preview.title": "Pump station flow retest",
  "appearance.preview.p1a":
    "Retest result: at the same outlet pressure, the second flow reading dropped by ",
  "appearance.preview.p1b":
    ", and the oil temperatures of the two runs differed by 8 °C.",
  "appearance.preview.h2": "How to rule out temperature effects",
  "appearance.preview.h3": "Retest order",
  "appearance.preview.p2a":
    "Unify the test conditions first, then compare flow at different oil temperatures. ",
  "appearance.preview.p2mark": "Key finding",
  "appearance.preview.p2b":
    " should be judged against the test records; ",
  "appearance.preview.p2em": "temperature rise",
  "appearance.preview.p2c": " cannot be ignored.",
  "appearance.preview.li1":
    "After verifying the shaft speed (±0.2% accuracy), keep it consistent across both runs.",
  "appearance.preview.li2":
    "Record the flow once the oil temperature stabilizes.",
  "appearance.preview.quote":
    "A difference between two flow readings alone cannot prove the pump is worn.",
  "appearance.preview.th.condition": "Condition",
  "appearance.preview.th.temperature": "Temperature",
  "appearance.preview.th.flow": "Flow",
  "appearance.preview.td.initial": "Initial run",
  "appearance.preview.td.retest": "Retest",
  "appearance.preview.p3a": "Use ",
  "appearance.preview.p3b": " to recalculate the difference.",
} as const satisfies Partial<Record<MessageKey, string>>;
