import { iconSymbols } from "@oriel/icons";

export type IconName = keyof typeof iconSymbols;

/**
 * Decoration. A control with nothing but an icon needs an `aria-label`. The drawings are in the
 * HTML of the page, see `build/icons.ts`.
 */
export function Icon(props: { readonly name: IconName }) {
  return (
    <svg class="icon" aria-hidden="true">
      <use href={`#${iconSymbols[props.name]}`} />
    </svg>
  );
}
