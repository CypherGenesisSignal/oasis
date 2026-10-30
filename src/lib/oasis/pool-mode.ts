import { useSyncExternalStore } from "react";
export type PoolMode = "local" | "shared";
let mode: PoolMode = "local";
const listeners = new Set<() => void>();
export function setPoolMode(next: PoolMode) { mode = next; listeners.forEach(fn => fn()); }
export function currentPoolMode() { return mode; }
export function usePoolMode() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, currentPoolMode, () => "local" as const); }