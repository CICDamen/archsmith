// Bridges the DOM-free controllers to React: each change publishes a fresh snapshot.
import { useSyncExternalStore } from "react";

export class Store<T extends object> {
  private snapshot: Readonly<T>;
  private readonly listeners = new Set<() => void>();

  constructor(initial: Readonly<T>) {
    this.snapshot = { ...initial };
  }

  /** Publishes a copy of `state`; the controllers mutate theirs in place. */
  set(state: Readonly<T>): void {
    this.snapshot = { ...state };
    for (const listener of this.listeners) listener();
  }

  get = (): Readonly<T> => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export function useStore<T extends object>(store: Store<T>): Readonly<T> {
  return useSyncExternalStore(store.subscribe, store.get);
}
