import { Show } from "solid-js";

export const LOCKED_TITLE = "Password Keeper is locked";
export const EMPTY_TITLE = "No saved items for this site";
export const NOMATCH_TITLE = "Nothing matches what you typed";

function State(props: { readonly title: string; readonly detail?: string }) {
  return (
    <div class="state">
      <p class="state-title">{props.title}</p>
      <Show when={props.detail}>
        <p class="state-detail">{props.detail}</p>
      </Show>
    </div>
  );
}

export function Locked() {
  return <State title={LOCKED_TITLE} detail="Open the extension from the toolbar to unlock." />;
}

export function Empty() {
  return <State title={EMPTY_TITLE} />;
}

export function NoMatch() {
  return <State title={NOMATCH_TITLE} />;
}
