import { useSyncExternalStore } from "react";
export type PoolMode = "local" | "shared";
let mode: PoolMode = "local";
const listeners = new Set<() => void>();
export function setPoolMode(next: PoolMode) { mode = next; listeners.forEach(fn => fn()); }
export function currentPoolMode() { return mode; }
export function usePoolMode() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, currentPoolMode, () => "local" as const); }
/** Pool version produced by this tab's latest write; its memories were already reloaded for it. */
let ownWrite: number | null = null;
export function noteOwnWrite(version: number) { ownWrite = version; }
export function lastOwnWrite() { return ownWrite; }
