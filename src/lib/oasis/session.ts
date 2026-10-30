import { useSyncExternalStore } from "react";
let signedIn = false;
const listeners = new Set<() => void>();
export function updateSession(value: boolean) { signedIn = value; listeners.forEach(fn => fn()); }
export function useSignedIn() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => signedIn, () => false); }