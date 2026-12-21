import { defaultClassifier } from "../../src/engine/classify.ts";
import { composedQuery, type FieldElement, fieldsWithin } from "../../src/engine/dom.ts";
import { type Form, readForm } from "../../src/engine/form.ts";
import type { FieldResult, PageResult } from "./score.ts";

// Bundled and run inside a fixture page. Reports what the engine makes of every field.

function find(selector: string): Element | null {
  let root: ParentNode = document;
  let found: Element | null = null;
  for (const step of selector.split(" >>> ")) {
    found = root.querySelector(step);
    if (found === null) return null;
    root = found.shadowRoot ?? found;
  }
  return found;
}

function evaluatePage(selectors: readonly string[], ignoreAutocomplete: boolean): PageResult {
  const classifier = defaultClassifier();
  if (ignoreAutocomplete) {
    for (const it of composedQuery(document.documentElement, "[autocomplete]")) {
      it.removeAttribute("autocomplete");
    }
  }
  const named = new Map(selectors.map((selector) => [find(selector), selector]));

  const timings: number[] = [];
  const forms = new Map<FieldElement, Form>();
  const fields = fieldsWithin(document.documentElement).map((field): FieldResult => {
    let form = forms.get(field);
    if (form === undefined) {
      const start = performance.now();
      form = readForm(field, classifier);
      timings.push(performance.now() - start);
      forms.set(field, form);
    }
    const entry = form.entries.find(({ element }) => element === field);
    const { veto = null, score = 0, signals = [] } = entry?.classification ?? {};
    const selector = named.get(field);
    return {
      selector: selector ?? `<${field.localName} id="${field.id}">`,
      expected: selector !== undefined,
      kind: entry?.kind ?? null,
      intent: form.intent,
      ...{ veto, score, signals },
    };
  });
  return { fields, timings };
}

Object.assign(globalThis, { evaluatePage });
