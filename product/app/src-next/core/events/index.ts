/**
 * core/events 事件总线导出入口。
 * 依赖边界：属于 core 层，仅可依赖 shared。
 */

export {
  TypedEventBus,
  createAppEventBus,
  type AppEventMap,
  type EventHandler,
  type TypedEventBusOptions,
} from "./eventBus";
