import { iconSymbols } from "@pk/icons";
import sprite from "@pk/icons/sprite.svg?url&no-inline";

export type IconName = keyof typeof iconSymbols;

/** Decoration. A control with nothing but an icon needs an `aria-label`. */
export function Icon(props: { readonly name: IconName }) {
  return (
    <svg class="icon" aria-hidden="true">
      <use href={`${sprite}#${iconSymbols[props.name]}`} />
    </svg>
  );
}
