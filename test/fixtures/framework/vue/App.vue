<script setup lang="ts">
import { computed, createApp, defineComponent, h, nextTick, onMounted, ref } from "vue";
import { submit } from "../app.ts";
import type { Route } from "../contract.ts";

// All six pages live here, and `route` picks one. Every page is written in the language of its route.
defineProps<{ route: Route }>();

const textOf = (event: Event): string => (event.target as HTMLInputElement).value;

// controlled: Vue holds both values and gives them back with every rendering.
const cUser = ref("");
const cPass = ref("");
const sendControlled = (): void => submit({ username: cUser.value, password: cPass.value });

// uncontrolled: `v-model.lazy` writes the refs on `change` only.
const uUser = ref("");
const uPass = ref("");
const sendUncontrolled = (): void => submit({ username: uUser.value, password: uPass.value });

// formatted: the ref holds digits, the input shows them in groups of four.
const holder = ref("");
const digits = ref("");
const expiry = ref("");
const code = ref("");
const grouped = computed(() => digits.value.replace(/(\d{4})(?=\d)/g, "$1 "));
const setDigits = (event: Event): void => {
  digits.value = textOf(event).replace(/\D/g, "");
};
const sendFormatted = (): void => {
  submit({
    cardholder: holder.value,
    number: digits.value,
    expiry: expiry.value,
    code: code.value,
  });
};

// delayed: the form arrives late, and its inputs are replaced by new ones once after that.
const shown = ref(false);
const generation = ref(0);
const dUser = ref("");
const dPass = ref("");
const sendDelayed = (): void => submit({ username: dUser.value, password: dPass.value });

// dialog
const open = ref(false);
const dialogEl = ref<HTMLDialogElement | null>(null);
const gUser = ref("");
const gPass = ref("");
const openDialog = async (): Promise<void> => {
  open.value = true;
  await nextTick();
  dialogEl.value?.showModal();
};
const sendDialog = (): void => submit({ username: gUser.value, password: gPass.value });

// shadow: the form is mounted into a shadow root, where the template compiler cannot reach, so `h`.
const ShadowSignIn = defineComponent(() => {
  const username = ref("");
  const password = ref("");
  return () =>
    h(
      "form",
      {
        onSubmit: (event: Event) => {
          event.preventDefault();
          submit({ username: username.value, password: password.value });
        },
      },
      [
        h("h1", "図書館にサインイン"),
        h("label", { for: "user" }, "ユーザー名"),
        h("input", {
          id: "user",
          value: username.value,
          onInput: (event: Event) => {
            username.value = textOf(event);
          },
        }),
        h("label", { for: "pass" }, "パスワード"),
        h("input", {
          id: "pass",
          type: "password",
          value: password.value,
          onInput: (event: Event) => {
            password.value = textOf(event);
          },
        }),
        h("button", { type: "submit" }, "サインイン"),
      ],
    );
});

const host = ref<HTMLDivElement | null>(null);

onMounted(() => {
  setTimeout(() => {
    shown.value = true;
  }, 300);
  setTimeout(() => {
    generation.value = 1;
  }, 500);
});

onMounted(() => {
  const root = host.value?.attachShadow({ mode: "open" });
  if (root === undefined) return;
  const target = document.createElement("div");
  root.append(target);
  createApp(ShadowSignIn).mount(target);
});
</script>

<template>
  <form v-if="route === 'controlled'" @submit.prevent="sendControlled">
    <h1>Entrar na biblioteca</h1>
    <label for="user">Nome de usuário</label>
    <input id="user" :value="cUser" @input="cUser = textOf($event)" />
    <label for="pass">Senha</label>
    <input id="pass" type="password" :value="cPass" @input="cPass = textOf($event)" />
    <button type="submit">Entrar</button>
  </form>

  <form v-if="route === 'uncontrolled'" @submit.prevent="sendUncontrolled">
    <h1>Acceso a la biblioteca</h1>
    <label for="user">Usuario</label>
    <input id="user" v-model.lazy="uUser" />
    <label for="pass">Contraseña</label>
    <input id="pass" type="password" v-model.lazy="uPass" />
    <button type="submit">Acceder</button>
  </form>

  <form v-if="route === 'formatted'" @submit.prevent="sendFormatted">
    <h1>Payment details</h1>
    <label for="cardholder">Name on card</label>
    <input id="cardholder" v-model="holder" />
    <label for="number">Card number</label>
    <input id="number" inputmode="numeric" maxlength="19" :value="grouped" @input="setDigits" />
    <label for="expiry">Expiry date (MM/YY)</label>
    <input id="expiry" maxlength="5" v-model="expiry" />
    <label for="code">Security code</label>
    <input id="code" type="password" inputmode="numeric" maxlength="4" v-model="code" />
    <button type="submit">Pay now</button>
  </form>

  <form v-if="route === 'delayed' && shown" @submit.prevent="sendDelayed">
    <h1>Connexion à la bibliothèque</h1>
    <label for="user">Identifiant</label>
    <input id="user" :key="'u' + generation" :value="dUser" @input="dUser = textOf($event)" />
    <label for="pass">Mot de passe</label>
    <input
      id="pass"
      :key="'p' + generation"
      type="password"
      :value="dPass"
      @input="dPass = textOf($event)"
    />
    <button type="submit">Se connecter</button>
  </form>

  <div v-if="route === 'dialog'">
    <dialog ref="dialogEl" @close="open = false">
      <form v-if="open" @submit.prevent="sendDialog">
        <h1>Anmeldung bei der Bibliothek</h1>
        <label for="user">Benutzername</label>
        <input id="user" :value="gUser" @input="gUser = textOf($event)" />
        <label for="pass">Passwort</label>
        <input id="pass" type="password" :value="gPass" @input="gPass = textOf($event)" />
        <button type="submit">Anmelden</button>
      </form>
    </dialog>
    <button type="button" @click="openDialog">Anmeldung öffnen</button>
  </div>

  <div v-if="route === 'shadow'" id="host" ref="host"></div>
</template>
