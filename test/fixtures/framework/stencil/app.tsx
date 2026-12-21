import { AttachInternals, Component, h, Prop, State } from "@stencil/core";

// Only components live here: `routes.ts` builds the pages from plain DOM.

/** A form-associated text field. With `lazy` it learns the value on change or blur only. */
@Component({ tag: "st-input", shadow: true, formAssociated: true })
export class StInput {
  @AttachInternals() internals!: ElementInternals;
  @Prop() label = "";
  @Prop() type = "text";
  @Prop() lazy = false;
  @State() value = "";

  private onInput = (event: Event) => {
    const { value } = event.currentTarget as HTMLInputElement;
    if (this.lazy) return;
    this.value = value;
    this.internals.setFormValue(value);
  };

  private onChange = (event: Event) => {
    const { value } = event.currentTarget as HTMLInputElement;
    this.value = value;
    this.internals.setFormValue(value);
  };

  private onKeyDown = (event: KeyboardEvent) => {
    // The inner input is in a shadow root, so the browser does not submit for it.
    if (event.key === "Enter") this.internals.form?.requestSubmit();
  };

  render() {
    return (
      <label>
        {this.label}
        <input
          id="field"
          type={this.type}
          value={this.value}
          onInput={this.onInput}
          onChange={this.onChange}
          onBlur={this.onChange}
          onKeyDown={this.onKeyDown}
        />
      </label>
    );
  }
}

/** A card number field: sends the digits, shows them in groups of four. */
@Component({ tag: "st-number", shadow: true, formAssociated: true })
export class StNumber {
  @AttachInternals() internals!: ElementInternals;
  @Prop() label = "";
  @Prop() grouped = false;
  @State() display = "";

  private onInput = (event: Event) => {
    const digits = (event.currentTarget as HTMLInputElement).value.replaceAll(/\D/g, "");
    this.display = this.grouped ? digits.replace(/(\d{4})(?=\d)/g, "$1 ") : digits;
    this.internals.setFormValue(digits);
  };

  private onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") this.internals.form?.requestSubmit();
  };

  render() {
    return (
      <label>
        {this.label}
        <input
          id="field"
          type="text"
          inputMode="numeric"
          value={this.display}
          onInput={this.onInput}
          onKeyDown={this.onKeyDown}
        />
      </label>
    );
  }
}
