<script lang="ts">
import { tick } from "svelte";
import { submit } from "../app.ts";
import type { Route } from "../contract.ts";

let { route }: { route: Route } = $props();

// es, controlled: the state is the only truth and flows back into the inputs.
let usuario = $state("");
let clave = $state("");

// fr, uncontrolled: the elements hold the values, the component reads them when sent.
let nombre: HTMLInputElement | undefined = $state();
let secreto: HTMLInputElement | undefined = $state();

// de, formatted: the digits live in the state, the groups of four only on screen.
let titular = $state("");
let numero = $state("");
let vence = $state("");
let codigo = $state("");
const agrupado = $derived(numero.replace(/(\d{4})(?=\d)/g, "$1 "));

// pt, delayed: nothing at first, then the form, then new elements for the same fields.
let visto = $state(false);
let versao = $state(0);
let nome = $state("");
let senha = $state("");
$effect(() => {
  if (route !== "delayed") return;
  const aparece = setTimeout(() => {
    visto = true;
  }, 300);
  const troca = setTimeout(() => {
    versao = 1;
  }, 500);
  return () => {
    clearTimeout(aparece);
    clearTimeout(troca);
  };
});

// it, dialog
let aperto = $state(false);
let dialogo: HTMLDialogElement | undefined = $state();
let utente = $state("");
let parola = $state("");
const apri = async (): Promise<void> => {
  aperto = true;
  await tick();
  dialogo?.showModal();
};

// nl, shadow
let gebruiker = $state("");
let wachtwoord = $state("");
</script>

{#if route === "controlled"}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      submit({ username: usuario, password: clave });
    }}
  >
    <h1>Entrar en la biblioteca</h1>
    <label for="user">Usuario</label>
    <input id="user" bind:value={usuario} />
    <label for="pass">Contraseña</label>
    <input id="pass" type="password" bind:value={clave} />
    <button type="submit">Entrar</button>
  </form>
{:else if route === "uncontrolled"}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      submit({ username: nombre?.value ?? "", password: secreto?.value ?? "" });
    }}
  >
    <h1>Connexion à la médiathèque</h1>
    <label for="user">Nom d'utilisateur</label>
    <input id="user" bind:this={nombre} />
    <label for="pass">Mot de passe</label>
    <input id="pass" type="password" bind:this={secreto} />
    <button type="submit">Se connecter</button>
  </form>
{:else if route === "formatted"}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      submit({ cardholder: titular, number: numero, expiry: vence, code: codigo });
    }}
  >
    <h1>Kartenzahlung</h1>
    <label for="holder">Karteninhaber</label>
    <input id="holder" bind:value={titular} />
    <label for="number">Kartennummer</label>
    <input
      id="number"
      inputmode="numeric"
      value={agrupado}
      oninput={(event) => {
        numero = event.currentTarget.value.replace(/\D/g, "").slice(0, 16);
      }}
    />
    <label for="expiry">Gültig bis (MM/JJ)</label>
    <input id="expiry" inputmode="numeric" bind:value={vence} />
    <label for="code">Prüfziffer</label>
    <input id="code" inputmode="numeric" bind:value={codigo} />
    <button type="submit">Zahlen</button>
  </form>
{:else if route === "delayed"}
  {#if visto}
    <form
      onsubmit={(event) => {
        event.preventDefault();
        submit({ username: nome, password: senha });
      }}
    >
      <h1>Entrar na conta</h1>
      {#key versao}
        <label for="user">Usuário</label>
        <input id="user" bind:value={nome} />
        <label for="pass">Senha</label>
        <input id="pass" type="password" bind:value={senha} />
      {/key}
      <button type="submit">Entrar</button>
    </form>
  {/if}
{:else if route === "dialog"}
  <h1>Accesso all'area riservata</h1>
  <button type="button" onclick={apri}>Apri accesso</button>
  <dialog bind:this={dialogo}>
    {#if aperto}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          submit({ username: utente, password: parola });
        }}
      >
        <label for="user">Nome utente</label>
        <input id="user" bind:value={utente} />
        <label for="pass">Password</label>
        <input id="pass" type="password" bind:value={parola} />
        <button type="submit">Accedi</button>
      </form>
    {/if}
  </dialog>
{:else}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      submit({ username: gebruiker, password: wachtwoord });
    }}
  >
    <h1>Inloggen op je account</h1>
    <label for="user">Gebruikersnaam</label>
    <input id="user" bind:value={gebruiker} />
    <label for="pass">Wachtwoord</label>
    <input id="pass" type="password" bind:value={wachtwoord} />
    <button type="submit">Inloggen</button>
  </form>
{/if}
