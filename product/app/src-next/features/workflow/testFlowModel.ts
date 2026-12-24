/**
 * `test_flow` 领域模型的兼容出口。
 *
 * 校验实现位于 `core/testFlow/model.ts`，让 Agent 能力门禁与 Workflow 服务共用
 * 同一套深度步骤校验，同时保持既有 feature 内导入路径不变。
 */

export * from "../../core/testFlow/model";
