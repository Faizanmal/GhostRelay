// Kernel without the Automerge document service, for bundles that must not load WebAssembly.
export * from "./codec";
export * from "./envelope";
export * from "./registry";
export * from "./authority";
export * from "./projection";
export * from "./kernel";
export * from "./domain/events";
export * from "./domain/projectors";
export * from "./persistence/port";
export { MemoryPersistence } from "./persistence/memory";
export { DexiePersistence } from "./persistence/dexie";
