import { useSyncExternalStore } from "react";

export interface Store<T> {
  subscribe(listener: () => void): () => void;
  getSnapshot(): T;
}

export function usePlayback<T>(store: Store<T>): T {
  return useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
    () => store.getSnapshot(),
  );
}
