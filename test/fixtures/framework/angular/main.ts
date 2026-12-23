import {
  ChangeDetectorRef,
  Component,
  computed,
  type ElementRef,
  inject,
  signal,
  ViewChild,
  ViewEncapsulation,
} from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule } from "@angular/forms";
import { submit } from "../app.ts";

/** The text of an input event. Templates cannot reach module scope, so each page repeats it. */
function inputValue(event: Event): string {
  return (event.target as HTMLInputElement).value;
}

const signInForm = () =>
  new FormGroup({
    username: new FormControl("", { nonNullable: true }),
    password: new FormControl("", { nonNullable: true }),
  });

/** Both values live in signals, and every input event writes them back. */
@Component({
  selector: "oriel-page",
  template: `
    <form (submit)="save($event)">
      <h1>Sign in to the reading room</h1>
      <label for="user">Username</label>
      <input id="user" [value]="username()" (input)="username.set(text($event))" />
      <label for="pass">Password</label>
      <input id="pass" type="password" [value]="password()" (input)="password.set(text($event))" />
      <button type="submit">Sign in</button>
    </form>
  `,
})
export class ControlledPage {
  readonly username = signal("");
  readonly password = signal("");
  readonly text = inputValue;
  save(event: Event): void {
    event.preventDefault();
    submit({ username: this.username(), password: this.password() });
  }
}

/** The controls take a value over only when the user leaves the field. */
@Component({
  selector: "oriel-page",
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <h1>Acceso a la biblioteca</h1>
      <label for="user">Nombre de usuario</label>
      <input id="user" formControlName="username" />
      <label for="pass">Contraseña</label>
      <input id="pass" type="password" formControlName="password" />
      <button type="submit">Entrar</button>
    </form>
  `,
})
export class UncontrolledPage {
  readonly form = new FormGroup({
    username: new FormControl("", { nonNullable: true, updateOn: "blur" }),
    password: new FormControl("", { nonNullable: true, updateOn: "blur" }),
  });
  save(): void {
    submit(this.form.getRawValue());
  }
}

/** Keeps the card number as digits and shows them in groups of four. */
@Component({
  selector: "oriel-page",
  template: `
    <form (submit)="save($event)">
      <h1>Paiement par carte</h1>
      <label for="holder">Titulaire de la carte</label>
      <input id="holder" [value]="cardholder()" (input)="cardholder.set(text($event))" />
      <label for="number">Numéro de carte</label>
      <input id="number" inputmode="numeric" [value]="grouped()" (input)="typeNumber($event)" />
      <label for="expiry">Date d'expiration (MM/AA)</label>
      <input id="expiry" [value]="expiry()" (input)="expiry.set(text($event))" />
      <label for="code">Code de sécurité</label>
      <input id="code" inputmode="numeric" [value]="code()" (input)="code.set(text($event))" />
      <button type="submit">Payer</button>
    </form>
  `,
})
export class FormattedPage {
  readonly cardholder = signal("");
  readonly digits = signal("");
  readonly expiry = signal("");
  readonly code = signal("");
  readonly grouped = computed(() => this.digits().replace(/(\d{4})(?=\d)/gu, "$1 "));
  readonly text = inputValue;
  readonly typeNumber = (event: Event) => {
    this.digits.set(inputValue(event).replace(/\D/gu, ""));
  };
  save(event: Event): void {
    event.preventDefault();
    submit({
      cardholder: this.cardholder(),
      number: this.digits(),
      expiry: this.expiry(),
      code: this.code(),
    });
  }
}

/** The form arrives late, and its inputs are replaced once by new elements. */
@Component({
  selector: "oriel-page",
  imports: [ReactiveFormsModule],
  template: `
    <h1>Anmeldung</h1>
    @if (shown()) {
      <form [formGroup]="form" (ngSubmit)="save()">
        @for (version of [version()]; track version) {
          <label for="user">Benutzername</label>
          <input id="user" formControlName="username" />
          <label for="pass">Passwort</label>
          <input id="pass" type="password" formControlName="password" />
        }
        <button type="submit">Anmelden</button>
      </form>
    }
  `,
})
export class DelayedPage {
  readonly form = signInForm();
  readonly shown = signal(false);
  readonly version = signal(0);
  constructor() {
    setTimeout(() => this.shown.set(true), 300);
    setTimeout(() => this.version.set(1), 500);
  }
  save(): void {
    submit(this.form.getRawValue());
  }
}

/** The form only exists while the dialog is open; the button is the first focusable element. */
@Component({
  selector: "oriel-page",
  imports: [ReactiveFormsModule],
  template: `
    <button type="button" (click)="open()">Apri accesso</button>
    <dialog #dialog>
      @if (opened()) {
        <form [formGroup]="form" (ngSubmit)="save()">
          <h1>Accedi all'archivio</h1>
          <label for="user">Nome utente</label>
          <input id="user" formControlName="username" />
          <label for="pass">Password</label>
          <input id="pass" type="password" formControlName="password" />
          <button type="submit">Accedi</button>
        </form>
      }
    </dialog>
  `,
})
export class DialogPage {
  readonly form = signInForm();
  readonly opened = signal(false);
  @ViewChild("dialog") dialog!: ElementRef<HTMLDialogElement>;
  private readonly view = inject(ChangeDetectorRef);
  open(): void {
    this.opened.set(true);
    // The form has to exist before the dialog takes the focus, so it is rendered right here.
    this.view.detectChanges();
    this.dialog.nativeElement.showModal();
  }
  save(): void {
    submit(this.form.getRawValue());
  }
}

/** The host element gets the id `host`, so the fields are `#host >>> #user`. */
@Component({
  selector: "oriel-page",
  encapsulation: ViewEncapsulation.ShadowDom,
  host: { id: "host" },
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <h1>会員ログイン</h1>
      <label for="user">ユーザー名</label>
      <input id="user" formControlName="username" />
      <label for="pass">パスワード</label>
      <input id="pass" type="password" formControlName="password" />
      <button type="submit">ログイン</button>
    </form>
  `,
})
export class ShadowPage {
  readonly form = signInForm();
  save(): void {
    submit(this.form.getRawValue());
  }
}
