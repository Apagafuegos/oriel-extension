import { defineBatch } from "../corpus/batch.ts";

// Holdout batch: Western European forms, written from the README rules only.
export default defineBatch([
  {
    id: "en-hold-51",
    lang: "en",
    html: `
      <header>
        <form role="search" action="/find">
          <label for="catalogue-search">Search the catalogue</label>
          <input id="catalogue-search" name="q" type="search" placeholder="Titles, authors, subjects">
          <button type="submit">Go</button>
        </form>
      </header>
      <main>
        <h1>Member sign in</h1>
        <form action="/account/session" method="post">
          <table>
            <tr>
              <th><label for="f_01">Email address</label></th>
              <td><input id="f_01" name="f_01" type="email" autocomplete="email"></td>
            </tr>
            <tr>
              <th><label for="f_02">Password</label></th>
              <td><input id="f_02" name="f_02" type="password" autocomplete="current-password"></td>
            </tr>
            <tr>
              <td colspan="2" style="position:absolute;left:-9999px" aria-hidden="true">
                <label for="f_03">Company website</label>
                <input id="f_03" name="f_03" tabindex="-1" autocomplete="off">
              </td>
            </tr>
            <tr>
              <td colspan="2"><button type="submit">Sign in</button></td>
            </tr>
          </table>
          <p><a href="/help/password">I forgot my password</a></p>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#catalogue-search": "mustNotFill",
        "#f_01": "email",
        "#f_02": "currentPassword",
        "#f_03": "mustNotFill",
      },
    },
  },
  {
    id: "en-hold-52",
    lang: "en",
    html: `
      <main>
        <h1>The weekly digest</h1>
        <p>Three short stories in your inbox every Friday morning.</p>
        <form action="/newsletter" method="post">
          <label for="digest-email">Your email address</label>
          <input id="digest-email" name="email" type="email" placeholder="name@example.com">
          <button type="submit">Subscribe</button>
        </form>
        <hr>
        <form action="/archive/search" role="search">
          <input id="archive-search" name="q" type="search" aria-label="Search past issues" placeholder="Search past issues">
          <button type="submit">Search</button>
        </form>
        <hr>
        <form action="/letters" method="post">
          <label for="letter-body">Write to the editor</label>
          <textarea id="letter-body" name="body" rows="5"></textarea>
          <button type="submit">Send letter</button>
        </form>
      </main>`,
    expect: {
      intent: null,
      fields: {
        "#digest-email": "mustNotFill",
        "#archive-search": "mustNotFill",
        "#letter-body": "mustNotFill",
      },
    },
  },
  {
    id: "es-hold-51",
    lang: "es",
    html: `
      <main>
        <h1>Acceso para clientes</h1>
        <form action="/entrar" method="post">
          <p>
            <input id="correo" name="correo" type="email" placeholder="Correo electrónico">
          </p>
          <p>
            <input id="clave" name="clave" type="password" placeholder="Contraseña">
          </p>
          <p><label><input type="checkbox" name="recordar"> Mantener la sesión abierta</label></p>
          <p><button type="submit">Entrar</button></p>
          <p><a href="/recuperar">¿Has olvidado tu contraseña?</a></p>
        </form>
      </main>`,
    expect: { intent: "sign-in", fields: { "#correo": "email", "#clave": "currentPassword" } },
  },
  {
    id: "es-hold-52",
    lang: "es",
    html: `
      <main>
        <h1>Crea tu cuenta</h1>
        <form action="/alta" method="post">
          <p><label>Nombre <input id="nombre" name="nombre" autocomplete="given-name"></label></p>
          <p><label>Apellidos <input id="apellidos" name="apellidos" autocomplete="family-name"></label></p>
          <p><label>Correo electrónico <input id="alta-correo" name="email" type="email" autocomplete="email"></label></p>
          <p><label>Contraseña <input id="alta-clave" name="clave" type="password" autocomplete="new-password"></label></p>
          <p><label>Repite la contraseña <input id="alta-clave2" name="clave2" type="password"></label></p>
          <p><label><input type="checkbox" name="condiciones"> Acepto las condiciones del servicio</label></p>
          <p><button type="submit">Crear cuenta</button></p>
        </form>
      </main>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#nombre": "givenName",
        "#apellidos": "familyName",
        "#alta-correo": "email",
        "#alta-clave": "newPassword",
        "#alta-clave2": "confirmPassword",
      },
    },
  },
  {
    id: "fr-hold-51",
    lang: "fr",
    html: `
      <main>
        <h1>Connexion</h1>
        <form action="/connexion/suivant" method="post">
          <p><label for="identifiant">Identifiant ou adresse e-mail</label></p>
          <p><input id="identifiant" name="identifiant" type="text" autocomplete="username"></p>
          <p style="display:none"><input id="mdp-memoire" name="mdp" type="password" tabindex="-1"></p>
          <p>Vous saisirez votre mot de passe à l'étape suivante.</p>
          <p><button type="submit">Continuer</button></p>
        </form>
        <p>Pas encore de compte ? <a href="/inscription">S'inscrire</a></p>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#identifiant": "username", "#mdp-memoire": "mustNotFill" },
      steps: ["username", "currentPassword"],
    },
  },
  {
    id: "fr-hold-52",
    lang: "fr",
    html: `
      <main>
        <h2>Changer de mot de passe</h2>
        <form action="/compte/mot-de-passe" method="post">
          <p><label for="actuel">Mot de passe actuel</label></p>
          <p><input id="actuel" name="actuel" type="password" autocomplete="current-password"></p>
          <p><label for="nouveau">Nouveau mot de passe</label></p>
          <p><input id="nouveau" name="nouveau" type="password" autocomplete="new-password"></p>
          <p><label for="confirmation">Confirmer le nouveau mot de passe</label></p>
          <p><input id="confirmation" name="confirmation" type="password"></p>
          <p>Choisissez au moins douze caractères, dont un chiffre.</p>
          <p><button type="submit">Enregistrer</button></p>
        </form>
      </main>`,
    expect: {
      intent: "change-password",
      fields: {
        "#actuel": "currentPassword",
        "#nouveau": "newPassword",
        "#confirmation": "confirmPassword",
      },
    },
  },
  {
    id: "de-hold-51",
    lang: "de",
    html: `
      <main>
        <h1>Anmeldung für Mitglieder</h1>
        <login-box id="anmelde-box">
          <template shadowrootmode="open">
            <form action="/anmelden" method="post">
              <p>
                <input id="benutzer" name="benutzer" type="text" aria-label="Benutzername oder Kundennummer" autocomplete="username">
              </p>
              <p>
                <input id="kennwort" name="kennwort" type="password" aria-label="Passwort" autocomplete="current-password">
              </p>
              <p><button type="submit">Anmelden</button></p>
            </form>
          </template>
        </login-box>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#anmelde-box >>> #benutzer": "username",
        "#anmelde-box >>> #kennwort": "currentPassword",
      },
    },
  },
  {
    id: "de-hold-52",
    lang: "de",
    html: `
      <main>
        <h2>Zahlungsdaten</h2>
        <form action="/kasse/zahlung" method="post">
          <p><label for="karteninhaber">Name des Karteninhabers</label></p>
          <p><input id="karteninhaber" name="karteninhaber" autocomplete="cc-name"></p>
          <p><label for="kartennummer">Kartennummer</label></p>
          <p><input id="kartennummer" name="kartennummer" inputmode="numeric" maxlength="19" autocomplete="cc-number"></p>
          <p><label for="gueltig">Gültig bis (MM/JJ)</label></p>
          <p><input id="gueltig" name="gueltig" maxlength="5" placeholder="MM/JJ" autocomplete="cc-exp"></p>
          <p><label for="pruefziffer">Prüfziffer</label></p>
          <p><input id="pruefziffer" name="pruefziffer" type="password" inputmode="numeric" maxlength="4" autocomplete="cc-csc"></p>
          <p><label for="gutschein">Gutscheincode</label></p>
          <p><input id="gutschein" name="gutschein"></p>
          <p><button type="submit">Jetzt bezahlen</button></p>
        </form>
      </main>`,
    expect: {
      intent: "payment",
      fields: {
        "#karteninhaber": "cardholder",
        "#kartennummer": "cardNumber",
        "#gueltig": "cardExpCombined",
        "#pruefziffer": "cardCvv",
        "#gutschein": "mustNotFill",
      },
    },
  },
  {
    id: "pt-hold-51",
    lang: "pt",
    html: `
      <main>
        <h1>Confirme o seu acesso</h1>
        <p>Enviámos um código de seis dígitos para o seu telemóvel.</p>
        <form action="/verificar" method="post">
          <fieldset>
            <legend>Código de verificação</legend>
            <input id="c1" name="c1" inputmode="numeric" maxlength="1" aria-label="Dígito 1">
            <input id="c2" name="c2" inputmode="numeric" maxlength="1" aria-label="Dígito 2">
            <input id="c3" name="c3" inputmode="numeric" maxlength="1" aria-label="Dígito 3">
            <input id="c4" name="c4" inputmode="numeric" maxlength="1" aria-label="Dígito 4">
            <input id="c5" name="c5" inputmode="numeric" maxlength="1" aria-label="Dígito 5">
            <input id="c6" name="c6" inputmode="numeric" maxlength="1" aria-label="Dígito 6">
          </fieldset>
          <p><button type="submit">Confirmar</button></p>
          <p><a href="/reenviar">Reenviar o código</a></p>
        </form>
      </main>`,
    expect: {
      intent: "one-time-code",
      fields: {
        "#c1": "totp",
        "#c2": "totp",
        "#c3": "totp",
        "#c4": "totp",
        "#c5": "totp",
        "#c6": "totp",
      },
    },
  },
  {
    id: "pt-hold-52",
    lang: "pt",
    html: `
      <main>
        <h1>Alterar a palavra-passe</h1>
        <form action="/conta/palavra-passe" method="post">
          <p><label for="atual">Palavra-passe atual</label></p>
          <p><input id="atual" name="atual" type="password" autocomplete="current-password"></p>
          <p><label for="nova">Nova palavra-passe</label></p>
          <p><input id="nova" name="nova" type="password" autocomplete="new-password"></p>
          <p><label for="repetir">Repetir a nova palavra-passe</label></p>
          <p><input id="repetir" name="repetir" type="password"></p>
          <p><button type="submit">Guardar alterações</button></p>
        </form>
      </main>`,
    expect: {
      intent: "change-password",
      fields: {
        "#atual": "currentPassword",
        "#nova": "newPassword",
        "#repetir": "confirmPassword",
      },
    },
  },
  {
    id: "it-hold-51",
    lang: "it",
    html: `
      <main>
        <h2>Indirizzo di spedizione</h2>
        <form action="/spedizione" method="post">
          <p><label for="nome">Nome</label> <input id="nome" name="nome" autocomplete="given-name"></p>
          <p><label for="cognome">Cognome</label> <input id="cognome" name="cognome" autocomplete="family-name"></p>
          <p><label for="via">Indirizzo e numero civico</label> <input id="via" name="via" autocomplete="address-line1"></p>
          <p><label for="interno">Interno o scala</label> <input id="interno" name="interno" autocomplete="address-line2"></p>
          <p><label for="citta">Città</label> <input id="citta" name="citta" autocomplete="address-level2"></p>
          <p><label for="provincia">Provincia</label> <input id="provincia" name="provincia" autocomplete="address-level1"></p>
          <p><label for="cap">Codice postale</label> <input id="cap" name="cap" inputmode="numeric" autocomplete="postal-code"></p>
          <p>
            <label for="paese">Paese</label>
            <select id="paese" name="paese" autocomplete="country">
              <option>Italia</option>
              <option>Svizzera</option>
              <option>Francia</option>
            </select>
          </p>
          <p><button type="submit">Salva indirizzo</button></p>
        </form>
      </main>`,
    expect: {
      intent: "identity",
      fields: {
        "#nome": "givenName",
        "#cognome": "familyName",
        "#via": "addressLine1",
        "#interno": "addressLine2",
        "#citta": "city",
        "#provincia": "region",
        "#cap": "postalCode",
        "#paese": "country",
      },
    },
  },
  {
    id: "nl-hold-51",
    lang: "nl",
    html: `
      <main>
        <h1>Maak een account aan</h1>
        <p>Met een account bewaar je je favorieten en volg je je bestellingen.</p>
        <div>
          <p><label>E-mailadres <input id="reg-mail" name="email" type="email" autocomplete="email"></label></p>
          <p><label>Wachtwoord <input id="reg-wachtwoord" name="wachtwoord" type="password" autocomplete="new-password"></label></p>
          <p><label>Herhaal je wachtwoord <input id="reg-herhaal" name="herhaal" type="password"></label></p>
          <p><label><input type="checkbox" name="nieuwsbrief"> Stuur mij de nieuwsbrief</label></p>
          <p><button type="button">Account aanmaken</button></p>
        </div>
      </main>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#reg-mail": "email",
        "#reg-wachtwoord": "newPassword",
        "#reg-herhaal": "confirmPassword",
      },
    },
  },
]);
