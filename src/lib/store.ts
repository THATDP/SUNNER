import { useSyncExternalStore } from "react";

export function createStore<T extends object>(initial: T) {
  let state = initial;
  const subs = new Set<() => void>();
  const get = () => state;
  const set = (p: Partial<T> | ((s: T) => Partial<T>)) => {
    const patch = typeof p === "function" ? p(state) : p;
    state = { ...state, ...patch };
    subs.forEach((f) => f());
  };
  const subscribe = (f: () => void) => {
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  };
  function use<U>(sel: (s: T) => U): U {
    return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
  }
  return { get, set, subscribe, use };
}

type Fn = (data: never) => void;
const listeners = new Map<string, Set<Fn>>();
export const bus = {
  on<T>(type: string, fn: (d: T) => void) {
    let s = listeners.get(type);
    if (!s) listeners.set(type, (s = new Set()));
    s.add(fn as Fn);
    return () => {
      s!.delete(fn as Fn);
    };
  },
  emit<T>(type: string, data: T) {
    listeners.get(type)?.forEach((f) => (f as (d: T) => void)(data));
  },
};
