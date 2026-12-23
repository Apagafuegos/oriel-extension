import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { get } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Fixture, Stage } from "../corpus/batch.ts";
import {
  type CorpusEntry,
  checkCorpus,
  checkFixture,
  checkRoute,
  type RouteEntry,
} from "../corpus/check.ts";
import { loadCorpus, loadRoutes } from "../corpus/load.ts";
import { materialize } from "../corpus/page.ts";
import { type FieldResult, gateFailures, scoreCorpus } from "../corpus/score.ts";
import { startServer } from "../corpus/server.ts";

const fixture = (html: string, expect: Partial<Fixture["expect"]> = {}): Fixture => ({
  id: "en-example-01",
  lang: "en",
  html,
  expect: { intent: "sign-in", fields: { "#user": "username" }, ...expect },
});
const USER = '<input id="user">';
const entry = (it: Fixture, holdout = false): CorpusEntry => ({
  ...{ category: "plain", file: "x.fixture.ts", holdout, fixture: it },
});

describe("fixture check", () => {
  it("accepts a complete fixture, also with fields in shadow roots", () => {
    expect(checkFixture(fixture(USER))).toEqual([]);
    const html = `<x-a id="a"><template shadowrootmode="open"><input id="user"></template></x-a>`;
    expect(checkFixture(fixture(html, { fields: { "#a >>> #user": "username" } }))).toEqual([]);
  });

  it.each([
    [
      "a field without an expectation",
      fixture(`${USER}<input name="more">`),
      /name="more".*missing/,
    ],
    ["an editable region without one", fixture(`${USER}<p contenteditable></p>`), /missing/],
    [
      "a field that hides in a shadow root",
      fixture(
        `${USER}<b id="h"><template shadowrootmode="closed"><select id="s"></select></template></b>`,
      ),
      /#h >>> #s is missing/,
    ],
    ["an expectation without a field", fixture("<p>Empty</p>"), /#user matches 0/],
    ["an ambiguous selector", fixture(USER + USER), /matches 2/],
    [
      "free CSS selectors",
      fixture(USER, { fields: { "form input": "username" } }),
      /Selectors are/,
    ],
    ["an unknown kind", fixture(USER, { fields: { "#user": "nickname" as "username" } }), /fields/],
    ["a missing intent", fixture(USER, { intent: null }), /intent has to be null exactly/],
    ["scripts", fixture(`${USER}<script>1</script>`), /<script> is not allowed/],
    ["handlers", fixture('<input id="user" onfocus="x()">'), /onfocus/],
    ["other sites", fixture(`${USER}<img src="https://cdn.example/a.png">`), /leaves pk\.test/],
    ["protocol-relative addresses", fixture(`${USER}<a href="//evil.example">x</a>`), /leaves/],
    ["prefilled fields", fixture('<input id="user" value="jane">'), /has a value/],
    ["brands", fixture(`${USER}<p>Sign in with Google</p>`), /brand/],
    ["an id of another language", { ...fixture(USER), lang: "de" as const }, /start with "de-"/],
  ])("rejects %s", (_, value, message) => {
    expect(checkFixture(value).join("\n")).toMatch(message);
  });

  it("allows addresses on pk.test", () => {
    expect(checkFixture(fixture(`${USER}<a href="https://shop.pk.test/x">x</a>`))).toEqual([]);
  });
});

describe("flow check", () => {
  const PASSWORD = '<input id="pw" type="password">';
  const stage: Stage = { how: "page", html: PASSWORD, fields: { "#pw": "currentPassword" } };
  const flow = (stages: readonly Stage[], html = `${USER}<button data-next>Next</button>`) => ({
    ...fixture(html, { steps: ["username", "currentPassword"] }),
    flow: { stages },
  });

  it("accepts a flow whose steps are those of its pages", () => {
    expect(checkFixture(flow([stage]))).toEqual([]);
    const boxes = { "#a": "totp", "#b": "totp" } as const;
    const code: Stage = { how: "page", html: '<input id="a"><input id="b">', fields: boxes };
    const split = flow([code]);
    expect(
      checkFixture({ ...split, expect: { ...split.expect, steps: ["username", "totp"] } }),
    ).toEqual([]);
  });

  it.each([
    ["no stages", flow([]), /stages/],
    [
      "other steps than the pages have",
      flow([{ ...stage, fields: { "#pw": "totp" } }]),
      /steps has/,
    ],
    ["a field without an expectation", flow([{ ...stage, fields: {} }]), /stages\[0\]: .*missing/],
    ["scripts", flow([{ ...stage, html: `${PASSWORD}<script>1</script>` }]), /not allowed/],
    ["a step that nothing leads to", flow([stage], USER), /no \[data-next\]/],
    ["an insertion without a place", flow([{ ...stage, how: "insert" }]), /no \[data-slot\]/],
  ])("rejects %s", (_, value, message) => {
    expect(checkFixture(value).join("\n")).toMatch(message);
  });

  it("belongs to its category alone", () => {
    const wrong = [entry(flow([stage])), { ...entry(fixture(USER)), category: "flow" as const }];
    for (const it of wrong) {
      expect(checkCorpus([it]).errors.join()).toMatch(/exactly the category flow has a flow/);
    }
  });
});

describe("route check", () => {
  const route = (more: Partial<RouteEntry["route"]> = {}): RouteEntry => ({
    ...{ framework: "react", file: "react/expect.ts" },
    route: {
      ...{ id: "de-react-dialog-05", lang: "de", route: "dialog", intent: "sign-in" },
      ...{ fields: { "#user": "username" }, submitState: { username: "jane" } },
      ...more,
    },
  });

  it.each([
    ["an id of another route", { route: "delayed" }, /id has to be de-react-delayed-/],
    ["an unknown route", { route: "drawer" as "dialog" }, /route/],
    ["a filled field that the application does not send", { submitState: {} }, /submitState/],
    ["an application that sends nothing", { submitState: { username: "" } }, /submitState/],
  ])("rejects %s", (_, more, message) => {
    expect(checkRoute(route())).toEqual([]);
    expect(checkRoute(route(more as Partial<RouteEntry["route"]>)).join()).toMatch(message);
  });

  it("reports missing pages", () => {
    const { gaps, categories } = checkCorpus([], [route()]);
    expect(categories.framework).toBe(1);
    expect(gaps).toContain("react: no shadow page");
    expect(gaps).not.toContain("react: no dialog page");
  });
});

describe("corpus check", () => {
  it("reports duplicate ids and missing categories, languages and holdout", () => {
    const { errors, gaps } = checkCorpus([entry(fixture(USER)), entry(fixture(USER))]);
    expect(errors.join()).toMatch(/already used/);
    expect(gaps).toContain("plain: 2 of 60 fixtures");
    expect(gaps).toContain("tr: no fixture");
    expect(gaps.join()).toMatch(/holdout: 0 of 2/);
  });

  it("finds the real corpus valid, with every language in both parts", async () => {
    const [visible, holdout] = await Promise.all([loadCorpus("without"), loadCorpus("only")]);
    const report = checkCorpus([...visible, ...holdout], await loadRoutes());
    expect(report.errors).toEqual([]);
    expect(report.categories.plain).toBeGreaterThanOrEqual(86);
    for (const part of [visible, holdout]) {
      expect(new Set(part.map((it) => it.fixture.lang)).size).toBe(13);
    }
    expect(holdout).toHaveLength(36);
  });
});

describe("scoring", () => {
  const field = (selector: string, kind: FieldResult["kind"], more = {}): FieldResult => ({
    ...{ selector, kind, expected: true, intent: "sign-in", veto: null, score: 0, signals: [] },
    ...more,
  });
  const page = (fields: Fixture["expect"]["fields"], results: FieldResult[]) => ({
    entry: entry(fixture(USER, { fields })),
    result: { fields: results, timings: [] },
  });

  it("counts a wrong kind against precision and recall, and a missed one against recall", () => {
    const { overall, mistakes } = scoreCorpus([
      page({ "#a": "username", "#b": "email", "#c": "totp" }, [
        ...[field("#a", "username"), field("#b", "phone"), field("#c", null)],
      ]),
    ]);
    expect(overall).toMatchObject({ correct: 1, classified: 2, fillable: 3, precision: 0.5 });
    expect(overall.recall).toBeCloseTo(1 / 3);
    expect(mistakes.map(({ expected }) => expected)).toEqual(["email", "totp"]);
  });

  it("fails the gate for one field that must stay empty", () => {
    const results = Array.from({ length: 999 }, () =>
      page({ "#a": "username" }, [field("#a", "username")]),
    );
    expect(gateFailures(scoreCorpus(results))).toEqual([]);
    const unsafe = page({ "#t": "mustNotFill" }, [field("#t", "username")]);
    expect(gateFailures(scoreCorpus([...results, unsafe])).join()).toMatch(/must stay empty/);
  });

  it("names a field that the page has but the expectations do not", () => {
    const extra = field("<input>", null, { expected: false });
    const score = scoreCorpus([page({ "#a": "username" }, [field("#a", "username"), extra])]);
    expect(gateFailures(score).join()).toMatch(/<input> is missing from the expectations/);
  });

  it("fails for one weak language although the total is good", () => {
    const good = Array.from({ length: 995 }, () =>
      page({ "#a": "username" }, [field("#a", "username")]),
    );
    const missed = page({ "#a": "username" }, [field("#a", null)]);
    const turkish = { ...missed, entry: entry({ ...missed.entry.fixture, lang: "tr" }) };
    const score = scoreCorpus([...good, turkish]);
    expect(gateFailures(score)).toEqual(["tr: recall 0.0000 is below 0.93"]);
    expect(gateFailures(score, true)).toEqual([]);
  });

  it("holds the holdout to the overall limits", () => {
    const missed = page({ "#a": "username" }, [field("#a", null)]);
    expect(gateFailures(scoreCorpus([missed]), true)).toEqual([
      "overall: recall 0.0000 is below 0.98",
    ]);
  });
});

describe("pages", () => {
  const directory = mkdtempSync(join(tmpdir(), "oriel-corpus-test-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it("writes a document and its expectations", () => {
    const out = join(directory, "corpus");
    materialize([entry(fixture(USER))], out);
    const file = (name: string) => readFileSync(join(out, "plain/en-example-01", name), "utf8");
    expect(file("index.html")).toMatch(/^<!doctype html>\n<html lang="en">/);
    expect(JSON.parse(file("expect.json"))).toEqual({
      ...{ id: "en-example-01", lang: "en", intent: "sign-in", fields: { "#user": "username" } },
    });
    materialize([], out);
    expect(existsSync(join(out, "plain"))).toBe(false);
  });

  it("serves different hosts over HTTPS", async () => {
    const server = await startServer(({ hostname, pathname }) =>
      pathname === "/" ? `<p>${hostname}</p>` : undefined,
    );
    const request = (host: string, path: string) =>
      new Promise<string>((resolve, reject) => {
        const options = {
          ...{ host: "127.0.0.1", port: server.port, path, rejectUnauthorized: false },
          headers: { host: `${host}:${server.port}` },
        };
        get(options, (response) => {
          let body = `${response.statusCode} `;
          response.on("data", (chunk) => {
            body += chunk;
          });
          response.on("end", () => resolve(body));
        }).on("error", reject);
      });
    try {
      expect(await request("login.pk.test", "/")).toBe("200 <p>login.pk.test</p>");
      expect(await request("login.pk.test", "/none")).toBe("404 ");
    } finally {
      await server.close();
    }
  });
});
