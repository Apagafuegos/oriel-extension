import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ClipboardDevice, createClipboard } from "../../src/vault/clipboard.ts";
import { type MemoryArea, memoryArea } from "./support/background.ts";

interface FakeDevice extends ClipboardDevice {
  text: () => string;
  allowRead: boolean;
  broken: boolean;
}

function fakeDevice(initial = ""): FakeDevice {
  let text = initial;
  const device: FakeDevice = {
    allowRead: true,
    broken: false,
    text: () => text,
    async write(value) {
      if (device.broken) throw new Error("The clipboard refused the write");
      text = value;
    },
    async read() {
      return device.allowRead ? text : null;
    },
  };
  return device;
}

interface Made {
  readonly clipboard: ReturnType<typeof createClipboard>;
  readonly area: MemoryArea;
  readonly device: FakeDevice;
  readonly alarms: Map<string, number>;
  readonly errors: unknown[];
}

function make(options: { area?: MemoryArea; device?: FakeDevice; seconds?: number } = {}): Made {
  const area = options.area ?? memoryArea();
  const device = options.device ?? fakeDevice();
  const alarms = new Map<string, number>();
  const errors: unknown[] = [];
  const clipboard = createClipboard({
    device,
    area,
    now: () => Date.now(),
    clearAfterSeconds: async () => options.seconds ?? 30,
    wakeAt: (name, time) => {
      if (time === null) alarms.delete(name);
      else alarms.set(name, time);
    },
    onError: (error) => errors.push(error),
  });
  return { clipboard, area, device, alarms, errors };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => vi.useRealTimers());

it("removes the secret after the delay", async () => {
  const { clipboard, device, area, alarms } = make();
  await clipboard.copy("secret");
  expect(device.text()).toBe("secret");
  expect(alarms.get("clipboard")).toBe(Date.now() + 30_000);
  await vi.advanceTimersByTimeAsync(30_000);
  // Fake timers do not wait for the real crypto of the sweep.
  await vi.waitFor(() => expect(device.text()).toBe(" "));
  expect(await area.get("clipboard")).toEqual({});
});

it("does not clear when the delay is off", async () => {
  const { clipboard, device, area, alarms } = make({ seconds: 0 });
  await clipboard.copy("secret");
  expect(device.text()).toBe("secret");
  await vi.advanceTimersByTimeAsync(120_000);
  expect(device.text()).toBe("secret");
  expect(await area.get("clipboard")).toEqual({});
  expect(alarms.has("clipboard")).toBe(false);
});

it("leaves other text alone when reading is allowed", async () => {
  const { clipboard, device, area } = make();
  await clipboard.copy("secret");
  await device.write("something else");
  await vi.advanceTimersByTimeAsync(30_000);
  await vi.waitFor(async () => expect(await area.get("clipboard")).toEqual({}));
  expect(device.text()).toBe("something else");
});

it("clears without permission to read", async () => {
  const { clipboard, device } = make();
  device.allowRead = false;
  await clipboard.copy("secret");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(device.text()).toBe(" ");
});

it("clears when reading the clipboard fails", async () => {
  const { clipboard, device } = make();
  await clipboard.copy("secret");
  device.read = async () => {
    throw new Error("No permission");
  };
  await vi.advanceTimersByTimeAsync(30_000);
  expect(device.text()).toBe(" ");
});

it("clears at once when asked", async () => {
  const { clipboard, device, area } = make();
  await clipboard.copy("secret");
  await clipboard.clear();
  expect(device.text()).toBe(" ");
  expect(await area.get("clipboard")).toEqual({});
});

it("clears a pending secret of an earlier background", async () => {
  const area = memoryArea();
  const first = make({ area });
  await first.clipboard.copy("secret");
  const dueAt = first.alarms.get("clipboard");

  // A new background, as after a suspension. Nothing of the old one is left but the area.
  const device = fakeDevice("secret");
  const second = make({ area, device });

  await second.clipboard.sweep.run();
  expect(second.alarms.get("clipboard")).toBe(dueAt);
  expect(device.text()).toBe("secret");

  vi.setSystemTime(dueAt ?? 0);
  await second.clipboard.sweep.run();
  expect(device.text()).toBe(" ");
  expect(await area.get("clipboard")).toEqual({});
});

it("moves the time on a second copy", async () => {
  const { clipboard, device, alarms } = make();
  await clipboard.copy("first");
  const first = alarms.get("clipboard");
  await vi.advanceTimersByTimeAsync(5_000);
  await clipboard.copy("second");
  expect(alarms.get("clipboard")).toBe((first ?? 0) + 5_000);

  // The replaced timer must not clear the newer secret early.
  await vi.advanceTimersByTimeAsync(25_000);
  expect(device.text()).toBe("second");
  await vi.advanceTimersByTimeAsync(5_000);
  await vi.waitFor(() => expect(device.text()).toBe(" "));
});

it("asks to be woken before it writes", async () => {
  const { clipboard, device, alarms } = make();
  const write = device.write;
  let atWrite: number | undefined;
  device.write = (text) => {
    atWrite ??= alarms.get("clipboard");
    return write(text);
  };
  await clipboard.copy("secret");
  expect(atWrite).toBe(Date.now() + 30_000);
});

it("never stores the secret", async () => {
  const { clipboard, area } = make();
  await clipboard.copy("hunter2");
  expect(area.text()).not.toContain("hunter2");
});

it("keeps the previous pending clear when the copy fails", async () => {
  const { clipboard, device, area, alarms } = make();
  await clipboard.copy("first");
  const dueAt = alarms.get("clipboard");
  await vi.advanceTimersByTimeAsync(5_000);
  const before = (await area.get("clipboard"))["clipboard"];
  device.broken = true;
  await expect(clipboard.copy("second")).rejects.toThrow();
  expect((await area.get("clipboard"))["clipboard"]).toEqual(before);
  expect(alarms.get("clipboard")).toBe(dueAt);
});

it("removes the entry when a first copy fails", async () => {
  const { clipboard, device, area } = make();
  device.broken = true;
  await expect(clipboard.copy("secret")).rejects.toThrow();
  expect(await area.get("clipboard")).toEqual({});
});

it("keeps the pending clear when clearing fails", async () => {
  const { clipboard, device, area, alarms } = make();
  await clipboard.copy("secret");
  device.broken = true;
  const at = Date.now();
  await expect(clipboard.clear()).rejects.toThrow();
  expect((await area.get("clipboard"))["clipboard"]).toBeDefined();
  expect(alarms.get("clipboard")).toBe(at + 60_000);
  expect(device.text()).toBe("secret");
});
