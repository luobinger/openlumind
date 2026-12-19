/**
 * features/skills 对外导出桶。
 * 依赖边界：禁止跨 feature 导入其他 features/*。
 */

export {
  SkillsStore,
  buildDefaultSkillTemplate,
  createDefaultSkillsIpcPort,
  parseSkillFrontmatter,
  validateSkillName,
  type SkillEntry,
  type SkillScope,
  type SkillsIpcPort,
  type SkillsStoreState,
} from "./skillsStore";
export {
  SkillsSettingsView,
  type SkillsSettingsViewProps,
} from "./SkillsSettingsView";
