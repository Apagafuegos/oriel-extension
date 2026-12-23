import type { FieldKind, Part, SkipReason } from "@/src/protocol/kinds.ts";
import type { ContentEvent, Payload } from "@/src/protocol/messages.ts";
import type { Classifier } from "./classify.ts";
import { createStepWatch } from "./continuation.ts";
import { matchCustom } from "./custom-fields.ts";
import { deepestFocus, type FieldElement, fieldsWithin, isField } from "./dom.ts";
import { type Form, type FormField, readForm } from "./form.ts";
import { IDENTIFIERS } from "./intent.ts";
import type { Lifecycle } from "./lifecycle.ts";
import { selectorOf, setSiteRules } from "./overrides.ts";
import { submittedLogin } from "./save-detect.ts";
import { type Gate, setSplitCode, setValues } from "./set-value.ts";
import { readField } from "./signals.ts";
import { blockedReason, checkGate } from "./visibility.ts";

// The page's side of a fill. The background first asks what could be filled, without values. This
// script answers with the exact fields that the user can see. Only then does the background check
// the origin, decrypt those fields and send their values, over the port of this document.

/** The part of `runtime.Port` that a document needs. */
export interface BackgroundPort {
  postMessage(message: unknown): void;
  disconnect(): void;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: () => void): void };
}
type Outgoing =
  | ("field/focused" | "field/released" | "fill/ready" | "fill/result")
  | ("menu/key" | "menu/filter" | "menu/closed")
  | ("page/ready" | "form/shown" | "field/located" | "save/candidate");
type Skip = Payload<"fill/result">["skipped"][number];

/** A field that was offered for one fill. */
interface Planned {
  readonly field: FieldElement;
  /** What the item is asked for. A login's user name may go into an email field. */
  readonly kind: Part;
  /** What the field is, to find it again when the page replaces it. */
  readonly fieldKind: Part;
  /** All boxes of a code that is split into one per character. */
  readonly boxes?: readonly HTMLInputElement[];
}
interface PendingFill {
  readonly fillId: string;
  readonly planned: ReadonlyMap<string, Planned>;
  readonly skipped: readonly Skip[];
}

/** How many forms to compare when nobody said which one is meant. */
const MAX_FORMS = 20;

/** Short names for fields, so that messages can refer to them. */
function createFieldRefs() {
  const names = new WeakMap<Element, string>();
  let elements = new Map<string, WeakRef<FieldElement>>();
  let count = 0;
  return {
    refOf(field: FieldElement): string {
      const known = names.get(field);
      if (known !== undefined) return known;
      // Fields of closed forms would otherwise pile up in a long session.
      elements = new Map([...elements].filter(([, it]) => it.deref() !== undefined));
      const ref = `f${++count}`;
      names.set(field, ref);
      elements.set(ref, new WeakRef(field));
      return ref;
    },
    find: (ref: string) => elements.get(ref)?.deref(),
  };
}

const isBetter = (a: FormField, b: FormField | undefined) =>
  b === undefined || a.classification.score > b.classification.score;

/** Which fields of a form take which part of an item. `origin` is the field the user started in. */
export function planFill(form: Form, itemKinds: readonly Part[], origin?: FieldElement): Planned[] {
  const best = new Map<FieldKind, FormField>();
  for (const entry of form.entries) {
    const { element, kind, classification, codeIndex = 0 } = entry;
    if (kind === null || codeIndex > 0) continue;
    // The user pointed at this field. All other uncertain fields stay empty.
    if (classification.ambiguous && element !== origin) continue;
    const current = best.get(kind);
    const isPointedAt = current !== undefined && current.element === origin;
    if (element === origin || (!isPointedAt && isBetter(entry, current))) best.set(kind, entry);
  }
  const plan = new Map<Part, FormField>();
  for (const kind of itemKinds) {
    const entry = best.get(kind as FieldKind);
    if (entry !== undefined) plan.set(kind, entry);
  }
  // Sites that sign in with an email address or phone number call it that, not a user name.
  if (form.intent === "sign-in" && itemKinds.includes("username") && !plan.has("username")) {
    const identifier = IDENTIFIERS.find((kind) => best.has(kind) && !plan.has(kind));
    const entry = identifier && best.get(identifier);
    if (entry) plan.set("username", entry);
  }
  for (const part of itemKinds) {
    const entry = part.startsWith("custom:") ? matchCustom(form.entries, part) : undefined;
    if (entry !== undefined && ![...plan.values()].includes(entry)) plan.set(part, entry);
  }
  return form.entries.flatMap((entry) => {
    const [kind] = [...plan].find(([, it]) => it === entry) ?? [];
    if (kind === undefined) return [];
    const { element: field } = entry;
    const fieldKind = entry.kind ?? kind;
    if (entry.codeIndex === undefined) return [{ field, kind, fieldKind }];
    const start = form.entries.indexOf(entry);
    const rest = form.entries.slice(start + 1);
    const end = rest.findIndex(({ codeIndex = 0 }) => codeIndex === 0);
    const boxes = [entry, ...(end < 0 ? rest : rest.slice(0, end))].map(({ element }) => element);
    return [{ field, kind, fieldKind, boxes: boxes as HTMLInputElement[] }];
  });
}

/** A saved login must not end up in the form for new accounts next to it. */
const isMeantFor = ({ intent }: Form, itemKinds: readonly Part[]) =>
  intent !== null && !(intent === "sign-up" && itemKinds.includes("currentPassword"));

function readForms(classifier: Classifier): Form[] {
  const seen = new Set<FieldElement>();
  const forms: Form[] = [];
  for (const field of fieldsWithin(document.documentElement)) {
    if (seen.has(field)) continue;
    if (forms.length >= MAX_FORMS) break;
    const form = readForm(field, classifier);
    for (const it of form.fields) seen.add(it);
    forms.push(form);
  }
  return forms;
}

/** The form that takes most of an item. The first one wins a tie. */
function chooseForm(itemKinds: readonly Part[], classifier: Classifier): Form | undefined {
  let best: Form | undefined;
  let bestCount = 0;
  for (const form of readForms(classifier)) {
    if (!isMeantFor(form, itemKinds)) continue;
    const count = planFill(form, itemKinds).length;
    if (count > bestCount) [best, bestCount] = [form, count];
  }
  return best;
}

/** The background answers a focus long before this. */
const MISSED_MS = 1_000;

/** What the page demands of a new password. */
function limitsOf(field: FieldElement) {
  const { minLength = -1, maxLength = -1 } = field as Partial<HTMLInputElement>;
  const rules = field.getAttribute("passwordrules")?.slice(0, 512);
  return {
    ...(rules ? { rules } : {}),
    ...(minLength < 0 ? {} : { minlength: minLength }),
    ...(maxLength < 0 ? {} : { maxlength: maxLength }),
  };
}

/** What the background needs to write a value the way the page wants it. */
function formatOf({ field, kind }: Planned) {
  const { type, maxlength, placeholder, ariaLabel, label } = readField(field);
  // The type comes first, because a month input takes only one format.
  const texts = [type, placeholder, field.getAttribute("pattern"), ariaLabel, label];
  return {
    ...(maxlength === undefined ? {} : { maxlength }),
    ...(kind.startsWith("cardExp") || kind === "country"
      ? { hint: texts.filter(Boolean).join(" ").slice(0, 200) }
      : {}),
  };
}

/** Messages come from our own background, but a wrong shape must not break the page. */
function isEvent(message: unknown): message is ContentEvent {
  if (typeof message !== "object" || message === null) return false;
  const { v, type, payload } = message as Partial<ContentEvent>;
  return v === 1 && typeof type === "string" && typeof payload === "object" && payload !== null;
}

export interface TargetOptions {
  readonly connect: () => BackgroundPort;
  readonly classifier: () => Classifier;
  readonly lifecycle: () => Lifecycle;
  /** The menu next to a field, see `src/overlay/menu.ts`. */
  readonly menu?: () => {
    open(
      request: Extract<ContentEvent, { type: "menu/open" }>["payload"],
      field: FieldElement,
    ): Promise<void>;
    close(): void;
  };
  /** The notice in the corner, see `src/overlay/notice.ts`. */
  readonly notice?: () => {
    open(request: Extract<ContentEvent, { type: "notice/open" }>["payload"]): Promise<void>;
    close(): void;
  };
  /** Replaced only in tests, which run inside a frame of their own. */
  readonly gate?: Gate;
}

export function createTarget({
  connect,
  classifier,
  lifecycle,
  menu,
  notice,
  gate = checkGate,
}: TargetOptions) {
  const refs = createFieldRefs();
  let port: BackgroundPort | null = null;
  let messages = 0;
  let turns = 0;
  let pending: PendingFill | null = null;
  /** The field that the user is in, and until when a restarted background may have missed it. */
  let focus: { readonly payload: Payload<"field/focused">; missedUntil: number } | null = null;
  let isClosed = false;
  /** The path that the background knows. */
  let path: string | null = null;

  /** One port per document. The browser closes it together with the document. */
  function open(): BackgroundPort {
    if (port !== null) return port;
    const opened = connect();
    port = opened;
    opened.onMessage.addListener((message) => {
      if (port === opened && isEvent(message)) void receive(message);
    });
    const leaving = new AbortController();
    const forget = () => {
      leaving.abort();
      if (port !== opened) return;
      port = null;
      pending = null;
      path = null;
    };
    // The background was suspended or restarted, and knows nothing of a fill in progress.
    opened.onDisconnect.addListener(() => {
      forget();
      // A message that was on its way was lost, and the user waits for the menu.
      if (focus === null || performance.now() > focus.missedUntil) return;
      // Only once, so that a background that keeps failing is left alone.
      focus.missedUntil = 0;
      send("field/focused", focus.payload);
    });
    // The browser closes the ports of a page that it keeps for the back button, without telling the
    // page. When the page comes back, it needs a new one.
    addEventListener(
      "pagehide",
      () => {
        forget();
        steps.stop();
        opened.disconnect();
      },
      { signal: leaving.signal },
    );
    return opened;
  }
  function send<T extends Outgoing>(type: T, payload: Payload<T>): void {
    if (isClosed) return;
    open().postMessage({ v: 1, id: `c${++messages}`, type, payload });
  }

  const steps = createStepWatch(
    () => [
      ...new Set(
        readForms(classifier())
          .flatMap(({ entries }) => entries)
          .flatMap(({ kind }) => kind ?? []),
      ),
    ],
    (kinds) => send("form/shown", { kinds: [...kinds] }),
  );

  type Prepare = Extract<ContentEvent, { type: "fill/prepare" }>["payload"];
  type Values = Extract<ContentEvent, { type: "fill/values" }>["payload"];

  function formFor({ itemKinds, fieldRef }: Prepare): [Form | undefined, FieldElement?] {
    const origin = fieldRef === undefined ? undefined : refs.find(fieldRef);
    if (fieldRef !== undefined) {
      return origin?.isConnected ? [readForm(origin, classifier()), origin] : [undefined];
    }
    const [current] = lifecycle().form?.fields.filter((field) => field.isConnected) ?? [];
    const form = current && readForm(current, classifier());
    return form && isMeantFor(form, itemKinds) && planFill(form, itemKinds).length > 0
      ? [form]
      : [chooseForm(itemKinds, classifier())];
  }

  async function prepare(request: Prepare): Promise<void> {
    const { fillId, itemKinds } = request;
    // The menu may lie on top of a field of the same form.
    menu?.().close();
    // A new request replaces an unfinished one, whose values are then ignored.
    pending = null;
    const turn = ++turns;
    const asked = port;
    const [form, origin] = formFor(request);
    const planned = new Map<string, Planned>();
    const skipped: Skip[] = [];
    for (const it of form === undefined ? [] : planFill(form, itemKinds, origin)) {
      const reason = await gate(it.field);
      if (reason === null) planned.set(refs.refOf(it.field), it);
      else skipped.push({ kind: it.kind, reason });
    }
    // Fields that would fit, if only the page let anybody write into them.
    for (const { element, kind, classification } of form?.entries ?? []) {
      const wanted = kind === null ? classification.kind : null;
      const reason = blockedReason(element);
      const isKnown = [...planned.values(), ...skipped].some((it) => it.kind === wanted);
      if (wanted !== null && reason !== null && itemKinds.includes(wanted) && !isKnown) {
        skipped.push({ kind: wanted, reason });
      }
    }
    if (asked !== port || turn !== turns) return;
    if (planned.size === 0) {
      send("fill/result", { fillId, filled: [], skipped, failed: [] });
      return;
    }
    pending = { fillId, planned, skipped };
    send("fill/ready", {
      fillId,
      fields: [...planned].map(([fieldRef, it]) => ({ fieldRef, kind: it.kind, ...formatOf(it) })),
    });
  }

  /** The field that took the place of one that a new rendering removed. */
  function replacementOf(gone: Planned, planned: readonly Planned[]): Planned | undefined {
    const others = planned.filter(({ field }) => field !== gone.field && field.isConnected);
    const near = others[0]?.field ?? lifecycle().form?.fields.find((it) => it.isConnected);
    const form = near ? readForm(near, classifier()) : chooseForm([gone.kind], classifier());
    const [found] = form === undefined ? [] : planFill(form, [gone.kind]);
    return found?.fieldKind === gone.fieldKind &&
      !planned.some(({ field }) => field === found.field)
      ? found
      : undefined;
  }

  async function fillAll(
    planned: readonly Planned[],
    values: ReadonlyMap<Planned, string>,
  ): Promise<Map<Planned, SkipReason | null>> {
    const results = new Map<Planned, SkipReason | null>();
    const simple = planned.filter(({ boxes }) => boxes === undefined);
    const reasons = await setValues(
      simple.map((it) => ({ field: it.field, kind: it.kind, value: values.get(it) ?? "" })),
      gate,
    );
    for (const [index, it] of simple.entries()) results.set(it, reasons[index] ?? null);
    for (const it of planned) {
      if (it.boxes === undefined) continue;
      let reason: SkipReason | null = null;
      for (const box of it.boxes) reason ??= await gate(box);
      results.set(it, reason ?? (await setSplitCode(it.boxes, values.get(it) ?? "")));
    }
    return results;
  }

  async function fill({ fillId, values }: Values): Promise<void> {
    const current = pending;
    if (current === null || current.fillId !== fillId) return;
    // Values are accepted once.
    pending = null;
    const accepted = new Map<Planned, string>();
    for (const { fieldRef, kind, value } of values) {
      const it = current.planned.get(fieldRef);
      if (it?.kind === kind) accepted.set(it, value);
    }
    const planned = [...accepted.keys()];
    // For the script that submits after a fill for an agent, see `src/agent/page.ts`.
    (globalThis as { orielFilled?: readonly Planned[] }).orielFilled = planned;
    const focused = deepestFocus(document.activeElement);
    const listen = lifecycle().ignoreFocus();
    const release = lifecycle().hold();
    let results: Map<Planned, SkipReason | null>;
    try {
      results = await fillAll(planned, accepted);
      for (const [gone, reason] of results) {
        if (reason !== "FieldGone") continue;
        const found = replacementOf(gone, planned);
        if (found === undefined) continue;
        planned.push(found);
        const value = accepted.get(gone) ?? "";
        results.set(gone, (await fillAll([found], new Map([[found, value]]))).get(found) ?? null);
      }
    } finally {
      if (focused instanceof HTMLElement && focused.isConnected && focused !== document.body) {
        focused.focus({ preventScroll: true });
      }
      release();
      listen();
    }
    const failed = [...results].flatMap(([{ kind }, reason]) =>
      reason === null ? [] : [{ kind, reason }],
    );
    const filled = [...results].flatMap(([{ kind }, reason]) => (reason === null ? [kind] : []));
    send("fill/result", { fillId, filled, skipped: [...current.skipped], failed });
  }

  function receive(event: ContentEvent): Promise<void> | undefined {
    if (event.type === "menu/open") {
      const { fieldRef, token } = event.payload;
      const field = refs.find(fieldRef);
      if (field?.isConnected && menu !== undefined) return menu().open(event.payload, field);
      send("menu/closed", { token, reason: "removed" });
      return undefined;
    }
    if (event.type === "menu/close") menu?.().close();
    if (event.type === "notice/open") return notice?.().open(event.payload);
    if (event.type === "notice/close") notice?.().close();
    if (event.type === "form/expect") steps.start();
    if (event.type === "page/rules") {
      setSiteRules(event.payload);
      lifecycle().refresh();
    }
    if (event.type === "field/locate") {
      const field = deepestFocus(document.activeElement);
      const selector = field !== null && isField(field) ? selectorOf(field) : undefined;
      send("field/located", selector === undefined ? {} : { selector });
    }
    if (event.type === "fill/prepare") return prepare(event.payload);
    if (event.type === "fill/values") return fill(event.payload);
    return undefined;
  }

  return {
    send,
    /** Introduces this document to the background, which may know something about the page. */
    hello(): void {
      if (path === location.pathname) return;
      path = location.pathname;
      send("page/ready", { path: path.slice(0, 2048) });
    },
    submitted(form: Form): void {
      const login = submittedLogin(form);
      if (login !== null) send("save/candidate", login);
    },
    /** Tells the background about a field that the user is in. */
    focused({ element, kind, classification }: FormField, { intent }: Form): void {
      if (kind === null || intent === null) return;
      const { signals } = classification;
      const scoreOf = (it: FieldKind) =>
        signals.reduce((sum, signal) => sum + (signal.kind === it ? signal.weight : 0), 0);
      const kinds = [...new Set([kind, ...signals.map((signal) => signal.kind)])]
        .map((it) => ({ kind: it, score: Math.max(0, Math.min(1000, scoreOf(it))) }))
        .slice(0, 8);
      const autocomplete = element.getAttribute("autocomplete") ?? "";
      const payload = {
        ...{ fieldRef: refs.refOf(element), kinds, intent },
        webauthn: autocomplete.toLowerCase().split(/\s+/).includes("webauthn"),
        ...(kind === "newPassword" || kind === "confirmPassword"
          ? { limits: limitsOf(element) }
          : {}),
      };
      send("field/focused", payload);
      focus = { payload, missedUntil: performance.now() + MISSED_MS };
    },
    released(): void {
      if (focus !== null && port !== null) {
        send("field/released", { fieldRef: focus.payload.fieldRef });
      }
      focus = null;
    },
    /** For good. What is still under way ends without a message. */
    close(): void {
      isClosed = true;
      pending = null;
      steps.stop();
      const opened = port;
      port = null;
      opened?.disconnect();
    },
  };
}
