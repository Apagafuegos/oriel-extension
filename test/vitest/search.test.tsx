import { afterEach, beforeAll, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { ItemSummary } from "@/src/protocol/messages.ts";
import { loadTexts } from "@/src/ui/i18n.ts";
import { Search } from "@/src/ui/Search.tsx";
import { expectAccessible, fakeClient, mount, unmount } from "./support/ui.ts";

beforeAll(() => loadTexts("en"));
afterEach(unmount);

/** An item with the ID and the text of its index. */
const item = (index: number, name = `Item ${index}`): ItemSummary => ({
  itemId: `id-${index}`,
  itemType: "login",
  name,
  subtitle: `user${index}`,
});

const catalogue = (count: number): readonly ItemSummary[] =>
  Array.from({ length: count }, (_, index) => item(index));

type SearchPayload = { readonly query: string; readonly offset: number; readonly limit: number };
const asked = (fake: ReturnType<typeof fakeClient>): readonly SearchPayload[] =>
  fake.payloads("items/search") as readonly SearchPayload[];

const inputOf = (host: HTMLElement): HTMLInputElement => {
  const field = host.querySelector<HTMLInputElement>("input");
  if (field === null) throw new Error("the search field is missing");
  return field;
};

const optionsOf = (host: HTMLElement): readonly HTMLElement[] => [
  ...host.querySelectorAll<HTMLElement>("[role=option]"),
];

const titlesOf = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll<HTMLElement>(".row-title")].map((it) => it.textContent ?? "");

/** Waits without a timer, so that a fast answer is not punished by the poll interval. */
async function settle(host: HTMLElement, first: string): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (titlesOf(host)[0] === first) return;
    await new Promise<void>((resolve) => queueMicrotask(resolve));
  }
  throw new Error(`the first row never became ${first}`);
}

it("search: renders only the visible rows and loads the pages on demand", async () => {
  const all = catalogue(10_000);
  const fake = fakeClient({
    "items/search": ({ offset, limit }) => ({
      total: all.length,
      items: all.slice(offset, offset + limit),
    }),
  });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  await expect.poll(() => optionsOf(host).length).toBeGreaterThan(0);

  // Only the rows around the viewport, and they are the right ones.
  const visible = optionsOf(host);
  expect(visible.length).toBeLessThan(45);
  expect(titlesOf(host)[0]).toBe("Item 0");
  const positions = visible.map((it) => Number(it.getAttribute("aria-posinset")));
  expect(positions[0]).toBe(1);
  expect(positions).toEqual(positions.map((_, index) => index + 1));

  // Page Down moves the current row without loading the whole vault.
  await userEvent.keyboard("{PageDown}");
  expect(asked(fake).length).toBeLessThan(5);

  // Scrolling to the bottom loads the last page and shows the last item.
  const list = host.querySelector<HTMLElement>("[role=listbox]");
  if (list === null) throw new Error("the list is missing");
  list.scrollTop = list.scrollHeight;
  list.dispatchEvent(new Event("scroll", { bubbles: true }));
  await expect.poll(() => titlesOf(host).includes("Item 9999")).toBe(true);

  const offsets = asked(fake).map(({ offset }) => offset);
  expect(new Set(offsets).size).toBe(offsets.length);
  expect(offsets).toContain(9900);
});

it("search: answers an input event without a noticeable delay", async () => {
  const fake = fakeClient({
    "items/search": ({ query, offset, limit }) => ({
      total: 10_000,
      items: Array.from({ length: limit }, (_, index) =>
        item(offset + index, `${query === "" ? "all" : query}-${offset + index}`),
      ),
    }),
  });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  const field = inputOf(host);
  await settle(host, "all-0");

  const times: number[] = [];
  for (let round = 0; round < 40; round += 1) {
    const query = `q${round}`;
    const start = performance.now();
    field.value = query;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await settle(host, `${query}-0`);
    times.push(performance.now() - start);
  }
  times.sort((left, right) => left - right);
  expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(50);
});

it("search: ignores the answer of an older query", async () => {
  type Answer = { readonly total: number; readonly items: readonly ItemSummary[] };
  const pending: ((answer: Answer) => void)[] = [];
  const fake = fakeClient({
    "items/search": () =>
      new Promise<Answer>((resolve) => {
        pending.push(resolve);
      }),
  });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  const field = inputOf(host);

  // The first query answers, so there is something on screen.
  pending[0]?.({ total: 1, items: [item(0, "Old")] });
  await expect.poll(() => titlesOf(host)[0]).toBe("Old");

  // Two new queries, the middle one answers late.
  for (const query of ["mid", "new"]) {
    field.value = query;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  // The old results stay until the newest answer is there.
  expect(titlesOf(host)[0]).toBe("Old");
  pending[1]?.({ total: 1, items: [item(0, "Mid")] });
  await Promise.resolve();
  await Promise.resolve();
  expect(titlesOf(host)[0]).toBe("Old");
  pending[2]?.({ total: 1, items: [item(0, "New")] });
  await expect.poll(() => titlesOf(host)[0]).toBe("New");
});

it("search: moves with the arrow keys and keeps the focus in the field", async () => {
  const chosen: string[] = [];
  const all = catalogue(10);
  const fake = fakeClient({
    "items/search": ({ offset, limit }) => ({
      total: all.length,
      items: all.slice(offset, offset + limit),
    }),
  });
  const host = mount(() => <Search client={fake.client} onChoose={(id) => chosen.push(id)} />);
  const field = inputOf(host);
  await expect.poll(() => optionsOf(host).length).toBeGreaterThan(0);
  expect(document.activeElement).toBe(field);

  await userEvent.keyboard("{ArrowDown}");
  const active = field.getAttribute("aria-activedescendant");
  expect(active).toBe("item-id-1");
  expect(host.querySelector(`#${active ?? ""}`)).not.toBeNull();

  await userEvent.keyboard("{Enter}");
  expect(chosen).toEqual(["id-1"]);
  expect(document.activeElement).toBe(field);

  await userEvent.keyboard("abc");
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("abc");
});

it("search: says when nothing is found and when the vault is empty", async () => {
  const empty = fakeClient({ "items/search": () => ({ total: 0, items: [] }) });
  const host = mount(() => <Search client={empty.client} onChoose={() => {}} />);
  await expect.poll(() => host.querySelector(".empty")?.textContent).toBe("Your vault is empty.");

  const field = inputOf(host);
  field.value = "nothing";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await expect.poll(() => host.querySelector(".empty")?.textContent).toBe("Nothing found");
});

it("search: shows a failure and hides it after a success", async () => {
  const fake = fakeClient({
    "items/search": ({ query }) => {
      if (query === "boom") throw new ProtocolError("Internal");
      return { total: 1, items: [item(0, "Found")] };
    },
  });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  const field = inputOf(host);

  field.value = "boom";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await expect.poll(() => host.querySelector(".error.message") !== null).toBe(true);

  field.value = "ok";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await expect.poll(() => titlesOf(host)[0]).toBe("Found");
  expect(host.querySelector(".error.message")).toBeNull();
});

it("search: shows no error when the vault is locked", async () => {
  const locked = fakeClient({
    "items/search": () => Promise.reject(new ProtocolError("VaultLocked")),
  });
  const host = mount(() => <Search client={locked.client} onChoose={() => {}} />);
  await expect.poll(() => host.querySelectorAll("[role=option]").length).toBe(0);
  expect(host.querySelector(".error.message")).toBeNull();
});

it("search: renders markup in a name as text", async () => {
  const fake = fakeClient({
    "items/search": () => ({ total: 1, items: [item(0, "<b>bold</b>")] }),
  });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  await expect.poll(() => titlesOf(host)[0]).toBe("<b>bold</b>");
  expect(host.querySelector(".row-title b")).toBeNull();
});

it("search: is accessible with results and without", async () => {
  const withItems = fakeClient({ "items/search": () => ({ total: 1, items: [item(0, "One")] }) });
  const host = mount(() => <Search client={withItems.client} onChoose={() => {}} />);
  await expect.poll(() => optionsOf(host).length).toBeGreaterThan(0);
  await expectAccessible(host);

  unmount();
  const empty = fakeClient({ "items/search": () => ({ total: 0, items: [] }) });
  const emptyHost = mount(() => <Search client={empty.client} onChoose={() => {}} />);
  await expect.poll(() => emptyHost.querySelector(".empty") !== null).toBe(true);
  await expectAccessible(emptyHost);
});

it("search: says nothing before the first answer", async () => {
  const fake = fakeClient({ "items/search": () => new Promise(() => {}) });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  await Promise.resolve();
  expect(host.textContent).toBe("");
});

it("search: starts at the top for a new query, also after scrolling", async () => {
  const fake = fakeClient({
    "items/search": ({ query, offset, limit }) => ({
      total: 1_000,
      items: Array.from({ length: limit }, (_, at) => item(offset + at, `${query}-${offset + at}`)),
    }),
  });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  await expect.poll(() => titlesOf(host)[0]).toBe("-0");
  host.querySelector("[role=listbox]")?.scrollTo(0, 32_100);
  await expect.poll(() => titlesOf(host).some((it) => it.startsWith("-57"))).toBe(true);
  const before = asked(fake).length;
  await userEvent.type(inputOf(host), "x");
  await expect.poll(() => titlesOf(host)[0]).toBe("x-0");
  expect(host.querySelector("[role=listbox]")?.scrollTop).toBe(0);
  expect(asked(fake).slice(before)[0]).toEqual({ query: "x", offset: 0, limit: 100 });
});

it("search: asks again for a page that failed", async () => {
  let isBroken = true;
  const fake = fakeClient({
    "items/search": ({ offset, limit }) => {
      if (offset === 900 && isBroken) throw new ProtocolError("Internal");
      return { total: 1_000, items: catalogue(1_000).slice(offset, offset + limit) };
    },
  });
  const host = mount(() => <Search client={fake.client} onChoose={() => {}} />);
  await expect.poll(() => titlesOf(host)[0]).toBe("Item 0");
  const list = host.querySelector("[role=listbox]");
  list?.scrollTo(0, 60_000);
  await expect.poll(() => host.querySelector(".error")).not.toBeNull();
  isBroken = false;
  list?.scrollTo(0, 0);
  await expect.poll(() => titlesOf(host)[0]).toBe("Item 0");
  list?.scrollTo(0, 60_000);
  await expect.poll(() => titlesOf(host).at(-1)).toBe("Item 999");
});
