import { MemoryStorage } from "@/core/storage/safeStorage";

/** 演示模式的持久化记录全部留在内存，避免虚拟路径污染真实工作区恢复链。 */
export const demoStorage = new MemoryStorage();
