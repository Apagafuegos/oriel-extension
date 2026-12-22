import { expect, it, vi } from "vitest";
import { type AutoLockBrowser, startAutoLock } from "../../src/vault/auto-lock.ts";

function fakeEvent<Args extends readonly unknown[]>() {
  const listeners: ((...args: Args) => void)[] = [];
  return {
    listeners,
    addListener: (listener: (...args: Args) => void) => {
      listeners.push(listener);
    },
    fire: (...args: Args) => {
      for (const listener of listeners) listener(...args);
    },
  };
}

function fakeSession() {
  return {
    lock: vi.fn(() => Promise.resolve()),
    sweep: { name: "session" as const, run: vi.fn(() => Promise.resolve()) },
  };
}

function fakeBrowser(withIdle: boolean) {
  const alarms = fakeEvent<[{ readonly name: string }]>();
  const startup = fakeEvent<[]>();
  const stateChanged = fakeEvent<[string]>();
  const browser: AutoLockBrowser = withIdle
    ? {
        alarms: { onAlarm: alarms },
        runtime: { onStartup: startup },
        idle: { onStateChanged: stateChanged },
      }
    : { alarms: { onAlarm: alarms }, runtime: { onStartup: startup } };
  return { browser, alarms, startup, stateChanged };
}

function start(withIdle = true) {
  const session = fakeSession();
  const { browser, alarms, startup, stateChanged } = fakeBrowser(withIdle);
  const onError = vi.fn();
  const autoLock = startAutoLock(session, browser, onError);
  return { session, autoLock, onError, alarms, startup, stateChanged };
}

it("registers every listener before it returns", () => {
  const { alarms, startup, stateChanged } = start();
  expect(alarms.listeners).toHaveLength(1);
  expect(startup.listeners).toHaveLength(1);
  expect(stateChanged.listeners).toHaveLength(1);
});

it("runs the sweep on the session alarm", () => {
  const { alarms, session } = start();
  alarms.fire({ name: "session" });
  expect(session.sweep.run).toHaveBeenCalledTimes(1);
  expect(session.lock).not.toHaveBeenCalled();
});

it("ignores an alarm with another name", () => {
  const { alarms, session } = start();
  alarms.fire({ name: "other" });
  expect(session.sweep.run).not.toHaveBeenCalled();
  expect(session.lock).not.toHaveBeenCalled();
});

it("locks only when the computer is locked", () => {
  const { stateChanged, session } = start();
  stateChanged.fire("idle");
  stateChanged.fire("active");
  expect(session.lock).not.toHaveBeenCalled();
  stateChanged.fire("locked");
  expect(session.lock).toHaveBeenCalledTimes(1);
});

it("works without idle", () => {
  const { autoLock, alarms, startup, session } = start(false);
  expect(autoLock.locksWithSystem).toBe(false);
  alarms.fire({ name: "session" });
  expect(session.sweep.run).toHaveBeenCalledTimes(1);
  startup.fire();
  expect(session.lock).toHaveBeenCalledTimes(1);
});

it("locks on browser startup", () => {
  const { autoLock, startup, session } = start();
  expect(autoLock.locksWithSystem).toBe(true);
  startup.fire();
  expect(session.lock).toHaveBeenCalledTimes(1);
});

it("reports an error from lock", async () => {
  const error = new Error("no storage");
  const session = {
    lock: vi.fn(() => Promise.reject(error)),
    sweep: { name: "session" as const, run: vi.fn(() => Promise.resolve()) },
  };
  const { browser, startup } = fakeBrowser(true);
  const onError = vi.fn();
  startAutoLock(session, browser, onError);
  startup.fire();
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error));
});

it("reports an error from the sweep", async () => {
  const error = new Error("no storage");
  const session = {
    lock: vi.fn(() => Promise.resolve()),
    sweep: { name: "session" as const, run: vi.fn(() => Promise.reject(error)) },
  };
  const { browser, alarms } = fakeBrowser(true);
  const onError = vi.fn();
  startAutoLock(session, browser, onError);
  alarms.fire({ name: "session" });
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error));
});
