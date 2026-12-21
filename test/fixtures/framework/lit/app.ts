import { html, LitElement, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { submit } from "../app.ts";

/** The words of a sign-in page, in the language of its route. */
const TEXTS = {
  controlled: { heading: "Sign in", user: "Username", pass: "Password", button: "Sign in" },
  uncontrolled: {
    heading: "Acceso",
    user: "Nombre de usuario",
    pass: "Contraseña",
    button: "Entrar",
  },
  delayed: { heading: "Entrar na conta", user: "Nome de usuário", pass: "Senha", button: "Entrar" },
  dialog: { heading: "Accesso riservato", user: "Nome utente", pass: "Password", button: "Accedi" },
  shadow: { heading: "Anmeldung", user: "Benutzername", pass: "Passwort", button: "Anmelden" },
};
type Texts = (typeof TEXTS)["controlled"];

/** Every page renders into a shadow root, closed unless a test has to look into it. */
abstract class Page extends LitElement {
  static override shadowRootOptions: ShadowRootInit = {
    ...LitElement.shadowRootOptions,
    mode: "closed",
  };

  protected send(event: Event, state: Readonly<Record<string, string>>): void {
    event.preventDefault();
    submit(state);
  }
}

/** A sign-in page: the two values and the form, bound in its own way by each page below. */
abstract class SignIn extends Page {
  static override properties = { username: { state: true }, password: { state: true } };
  declare username: string;
  declare password: string;
  protected abstract readonly texts: Texts;

  constructor() {
    super();
    this.username = this.password = "";
  }

  /** Writes the input that fired into the state, told apart by its id. */
  protected readonly take = (event: Event): void => {
    const input = event.currentTarget as HTMLInputElement;
    this[input.id === "user" ? "username" : "password"] = input.value;
  };

  protected readonly onSubmit = (event: Event): void => {
    this.send(event, { username: this.username, password: this.password });
  };

  protected form(): TemplateResult {
    return html`
      <form @submit=${this.onSubmit}>
        <h1>${this.texts.heading}</h1>
        ${this.fields()}
        <button type="submit">${this.texts.button}</button>
      </form>
    `;
  }

  /** The two fields next to the state. A page that re-creates them overrides this. */
  protected fields(): unknown {
    return html`
      <label for="user">${this.texts.user}</label>
      <input id="user" .value=${this.username} @input=${this.take} />
      <label for="pass">${this.texts.pass}</label>
      <input id="pass" type="password" .value=${this.password} @input=${this.take} />
    `;
  }
}

/** Every input shows the state, and every `input` event writes it. */
class Controlled extends SignIn {
  static override shadowRootOptions: ShadowRootInit = { ...LitElement.shadowRootOptions };
  protected override readonly texts = TEXTS.controlled;

  override render(): TemplateResult {
    return this.form();
  }
}

/** The inputs hold their own text; the state learns it on `change`. */
class Uncontrolled extends SignIn {
  static override shadowRootOptions: ShadowRootInit = { ...LitElement.shadowRootOptions };
  protected override readonly texts = TEXTS.uncontrolled;

  override render(): TemplateResult {
    return html`
      <form @submit=${this.onSubmit}>
        <h1>${this.texts.heading}</h1>
        <label for="user">${this.texts.user}</label>
        <input id="user" @change=${this.take} />
        <label for="pass">${this.texts.pass}</label>
        <input id="pass" type="password" @change=${this.take} />
        <button type="submit">${this.texts.button}</button>
      </form>
    `;
  }
}

/** The form arrives after 300 ms, and its inputs are new elements another 200 ms later. */
class Delayed extends SignIn {
  static override properties = { ...SignIn.properties, shown: { state: true }, n: { state: true } };
  declare shown: boolean;
  declare n: number;
  protected override readonly texts = TEXTS.delayed;

  constructor() {
    super();
    this.shown = false;
    this.n = 0;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    window.setTimeout(() => {
      this.shown = true;
      window.setTimeout(() => (this.n += 1), 200);
    }, 300);
  }

  override render(): TemplateResult | typeof nothing {
    return this.shown ? this.form() : nothing;
  }

  protected override fields(): unknown {
    return keyed(this.n, super.fields());
  }
}

/** Only a button, until it opens the form in a modal dialog. */
class Dialog extends SignIn {
  static override shadowRootOptions: ShadowRootInit = { ...LitElement.shadowRootOptions };
  static override properties = { ...SignIn.properties, open: { state: true } };
  declare open: boolean;
  protected override readonly texts = TEXTS.dialog;

  constructor() {
    super();
    this.open = false;
  }

  private readonly openDialog = (): void => {
    this.open = true;
  };

  protected override updated(): void {
    // The form exists only while the dialog is open, so this waits for that rendering.
    const dialog = this.renderRoot.querySelector("dialog");
    if (this.open && dialog !== null && !dialog.open) dialog.showModal();
  }

  override render(): TemplateResult {
    return html`
      <button type="button" @click=${this.openDialog}>Apri accesso</button>
      <dialog>${this.open ? this.form() : nothing}</dialog>
    `;
  }
}

/** `4111111111111111` as `4111 1111 1111 1111`. */
const group = (digits: string): string => digits.replace(/(\d{4})(?=\d)/gu, "$1 ");

/** The state keeps the digits of the card number; the input shows them grouped in fours. */
class Formatted extends Page {
  static override properties = {
    cardholder: { state: true },
    number: { state: true },
    expiry: { state: true },
    code: { state: true },
  };
  declare cardholder: string;
  declare number: string;
  declare expiry: string;
  declare code: string;

  constructor() {
    super();
    this.cardholder = this.number = this.expiry = this.code = "";
  }

  private readonly take = (event: Event): void => {
    const input = event.currentTarget as HTMLInputElement;
    const digits = input.value.replace(/\D/gu, "");
    this[input.id as "cardholder" | "number" | "expiry" | "code"] =
      input.id === "number" ? digits : input.value;
  };

  private readonly onSubmit = (event: Event): void => {
    const { cardholder, number, expiry, code } = this;
    this.send(event, { cardholder, number, expiry, code });
  };

  override render(): TemplateResult {
    return html`
      <form @submit=${this.onSubmit}>
        <h1>Paiement sécurisé</h1>
        <label for="cardholder">Titulaire de la carte</label>
        <input id="cardholder" .value=${this.cardholder} @input=${this.take} />
        <label for="number">Numéro de carte bancaire</label>
        <input id="number" .value=${group(this.number)} @input=${this.take} />
        <label for="expiry">Date d’expiration</label>
        <input id="expiry" .value=${this.expiry} @input=${this.take} />
        <label for="code">Cryptogramme visuel</label>
        <input id="code" .value=${this.code} @input=${this.take} />
        <button type="submit">Payer</button>
      </form>
    `;
  }
}

/** A field with a root of its own, so the `<form>` above it cannot see its input. */
class LitField extends LitElement {
  static override properties = { label: { type: String }, secret: { type: Boolean } };
  declare label: string;
  declare secret: boolean;

  constructor() {
    super();
    this.label = "";
    this.secret = false;
  }

  private readonly report = (event: Event): void => {
    const detail = (event.currentTarget as HTMLInputElement).value;
    this.dispatchEvent(new CustomEvent("field-input", { detail, bubbles: true, composed: true }));
  };

  /** Enter finds no form in this root, so the page around it is asked to send the form. */
  private readonly enter = (event: KeyboardEvent): void => {
    if (event.key !== "Enter") return;
    this.dispatchEvent(new CustomEvent("field-enter", { bubbles: true, composed: true }));
  };

  override render(): TemplateResult {
    return html`
      <label for="input">${this.label}</label>
      <input
        id="input"
        type=${this.secret ? "password" : "text"}
        @input=${this.report}
        @keydown=${this.enter}
      />
    `;
  }
}

/** The form is in a closed root; every field is an element of its own, with an open one. */
class Shadow extends SignIn {
  protected override readonly texts = TEXTS.shadow;

  private readonly learn = (event: Event): void => {
    const field =
      (event.currentTarget as HTMLElement).id === "pass-field" ? "password" : "username";
    this[field] = (event as CustomEvent<string>).detail;
  };

  private readonly enter = (): void => {
    this.renderRoot.querySelector<HTMLFormElement>("form")?.requestSubmit();
  };

  override render(): TemplateResult {
    return html`
      <form @submit=${this.onSubmit} @field-enter=${this.enter}>
        <h1>${this.texts.heading}</h1>
        <lit-field
          id="user-field"
          label=${this.texts.user}
          @field-input=${this.learn}
        ></lit-field>
        <lit-field
          id="pass-field"
          label=${this.texts.pass}
          secret
          @field-input=${this.learn}
        ></lit-field>
        <button type="submit">${this.texts.button}</button>
      </form>
    `;
  }
}

const PAGES = {
  controlled: Controlled,
  uncontrolled: Uncontrolled,
  delayed: Delayed,
  dialog: Dialog,
  formatted: Formatted,
  shadow: Shadow,
};

customElements.define("lit-field", LitField);
for (const [route, page] of Object.entries(PAGES)) customElements.define(`lit-${route}`, page);
