/** Counts what code leaves running, and how long its callbacks take. */
export function trackResources() {
  const observers = new Set<MutationObserver>();
  const timers = new Set<unknown>();
  const listeners = new Set<object>();
  let busy = 0;
  let longest = 0;
  const timed =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A) => {
      const start = performance.now();
      run(...args);
      const duration = performance.now() - start;
      busy += duration;
      longest = Math.max(longest, duration);
    };

  const original = {
    MutationObserver: globalThis.MutationObserver,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    addEventListener: EventTarget.prototype.addEventListener,
  };
  // Called without a receiver, as native functions demand.
  const { setTimeout: startTimer, clearTimeout: stopTimer } = original;
  class CountedObserver extends original.MutationObserver {
    constructor(callback: MutationCallback) {
      super(timed(callback));
    }
    override observe(target: Node, options?: MutationObserverInit) {
      observers.add(this);
      super.observe(target, options);
    }
    override disconnect() {
      observers.delete(this);
      super.disconnect();
    }
  }
  globalThis.MutationObserver = CountedObserver;
  globalThis.setTimeout = ((run: () => void, delay?: number) => {
    const id = startTimer(
      timed(() => {
        timers.delete(id);
        run();
      }),
      delay,
    );
    timers.add(id);
    return id;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: number) => {
    timers.delete(id);
    stopTimer(id);
  }) as typeof clearTimeout;
  const countListener: typeof original.addEventListener = function (
    this: unknown,
    type,
    listener,
    options,
  ) {
    const signal = typeof options === "object" ? options.signal : undefined;
    // Only the engine passes signals. The test runner has listeners of its own.
    if (signal !== undefined) {
      const entry = {};
      listeners.add(entry);
      original.addEventListener.call(signal, "abort", () => listeners.delete(entry));
    }
    return original.addEventListener.call(
      (this as EventTarget | undefined) ?? globalThis,
      type,
      listener,
      options,
    );
  };
  EventTarget.prototype.addEventListener = countListener;
  // The test runner puts its own function on the window.
  const windowListener = globalThis.addEventListener;
  globalThis.addEventListener = countListener as typeof globalThis.addEventListener;
  return {
    counts: () => ({
      observers: observers.size,
      timers: timers.size,
      listeners: listeners.size,
    }),
    /** Milliseconds spent in observer and timer callbacks. */
    work: () => ({ busy, longest }),
    restore() {
      Object.assign(globalThis, {
        MutationObserver: original.MutationObserver,
        setTimeout: original.setTimeout,
        clearTimeout: original.clearTimeout,
        addEventListener: windowListener,
      });
      EventTarget.prototype.addEventListener = original.addEventListener;
    },
  };
}
