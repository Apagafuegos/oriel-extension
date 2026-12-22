import type { Session } from "./session.ts";

interface BrowserEvent<Args extends readonly unknown[]> {
  addListener(listener: (...args: Args) => void): void;
}

/** The parts of `browser` that are needed here. */
export interface AutoLockBrowser {
  readonly alarms: { readonly onAlarm: BrowserEvent<[{ readonly name: string }]> };
  readonly runtime: { readonly onStartup: BrowserEvent<[]> };
  /**
   * Leave out where the browser never reports a locked computer. That is Firefox, which only
   * reports `idle`, and Safari, which has no such API. Only the deadline locks the vault there.
   */
  readonly idle?: { readonly onStateChanged: BrowserEvent<[string]> };
}

export interface AutoLock {
  /** Whether locking the computer locks the vault. The options page tells the user. */
  readonly locksWithSystem: boolean;
}

/**
 * Registers every listener before it returns. Awaiting anything first would lose the event that
 * woke the background, because the browser delivers it only while the background is starting.
 */
export function startAutoLock(
  session: Pick<Session, "lock" | "sweep">,
  browser: AutoLockBrowser,
  onError: (error: unknown) => void,
): AutoLock {
  const report = (work: Promise<void>): void => {
    void work.catch(onError);
  };

  browser.alarms.onAlarm.addListener(({ name }) => {
    if (name === session.sweep.name) report(session.sweep.run());
  });
  browser.idle?.onStateChanged.addListener((state) => {
    if (state === "locked") report(session.lock());
  });
  browser.runtime.onStartup.addListener(() => report(session.lock()));

  return { locksWithSystem: browser.idle !== undefined };
}
