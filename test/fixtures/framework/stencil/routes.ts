import { currentRoute, submit } from "../app.ts";
import type { Route } from "../contract.ts";
import "./app.tsx";

// The pages are plain DOM: only the form-associated field is a Stencil component, so
// `app.tsx` holds nothing but components.

interface FieldSpec {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly type?: string;
  readonly lazy?: boolean;
}

function field(spec: FieldSpec): HTMLElement {
  const element = document.createElement("st-input");
  element.setAttribute("id", spec.id);
  element.setAttribute("name", spec.name);
  element.setAttribute("label", spec.label);
  if (spec.type !== undefined) element.setAttribute("type", spec.type);
  if (spec.lazy === true) element.setAttribute("lazy", "");
  return element;
}

function mount(...children: readonly Node[]): void {
  document.getElementById("app")?.append(...children);
}

function startForm(heading: string): HTMLFormElement {
  const form = document.createElement("form");
  const title = document.createElement("h1");
  title.textContent = heading;
  form.append(title);
  return form;
}

/** Adds the one submit button, and sends the form state to `submit`. */
function endForm(form: HTMLFormElement, action: string): void {
  const button = document.createElement("button");
  button.type = "submit";
  button.textContent = action;
  form.append(button);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit(Object.fromEntries(new FormData(form)) as Record<string, string>);
  });
}

function signIn(fields: readonly FieldSpec[], heading: string, action: string): HTMLFormElement {
  const form = startForm(heading);
  for (const spec of fields) form.append(field(spec));
  endForm(form, action);
  return form;
}

/** A page that shows its sign-in form at once. */
const signInPage = (fields: readonly FieldSpec[], heading: string, action: string) => (): void =>
  mount(signIn(fields, heading, action));

function formattedPage(): void {
  const form = startForm("Paiement par carte");
  form.append(field({ id: "cardholder", name: "cardholder", label: "Titulaire de la carte" }));
  const number = document.createElement("st-number");
  number.setAttribute("id", "number");
  number.setAttribute("name", "number");
  number.setAttribute("label", "Numéro de carte");
  number.setAttribute("grouped", "");
  form.append(number);
  form.append(field({ id: "expiry", name: "expiry", label: "Expiration (MM/AA)" }));
  form.append(field({ id: "code", name: "code", label: "Code de sécurité" }));
  endForm(form, "Payer");
  mount(form);
}

/** Shows a sign-in form after 300 ms, and gives it new field components 200 ms later. */
function delayedPage(): void {
  const fields: readonly FieldSpec[] = [
    { id: "user", name: "username", label: "Nombre de usuario" },
    { id: "pass", name: "password", label: "Contraseña", type: "password" },
  ];
  window.setTimeout(() => {
    const form = signIn(fields, "Iniciar sesión", "Entrar");
    mount(form);
    window.setTimeout(() => {
      for (const spec of fields) form.querySelector(`#${spec.id}`)?.replaceWith(field(spec));
    }, 200);
  }, 300);
}

function dialogPage(): void {
  const opener = document.createElement("button");
  opener.type = "button";
  opener.textContent = "ログインを開く";
  const modal = document.createElement("dialog");
  mount(opener, modal);
  opener.addEventListener("click", () => {
    modal.showModal();
    // The form exists only while the dialog is open, so the page starts without inputs.
    modal.append(
      signIn(
        [
          { id: "user", name: "username", label: "ユーザー名" },
          { id: "pass", name: "password", label: "パスワード", type: "password" },
        ],
        "ログイン",
        "ログイン",
      ),
    );
  });
}

function shadowPage(): void {
  const host = document.createElement("div");
  host.id = "host";
  host.attachShadow({ mode: "open" }).append(
    signIn(
      [
        { id: "user", name: "username", label: "Nazwa użytkownika" },
        { id: "pass", name: "password", label: "Hasło", type: "password" },
      ],
      "Zaloguj się",
      "Zaloguj",
    ),
  );
  mount(host);
}

const PAGES: Readonly<Record<Route, () => void>> = {
  controlled: signInPage(
    [
      { id: "user", name: "username", label: "Username" },
      { id: "pass", name: "password", label: "Password", type: "password" },
    ],
    "Sign in to the reading room",
    "Sign in",
  ),
  uncontrolled: signInPage(
    [
      { id: "user", name: "username", label: "Benutzername", lazy: true },
      { id: "pass", name: "password", label: "Passwort", type: "password", lazy: true },
    ],
    "Anmelden im Lesesaal",
    "Anmelden",
  ),
  formatted: formattedPage,
  delayed: delayedPage,
  dialog: dialogPage,
  shadow: shadowPage,
};

PAGES[currentRoute()]();
