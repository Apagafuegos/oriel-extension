import { defineBatch } from "../../corpus/batch.ts";

// Romance languages: Spanish, French, Portuguese and Italian pages, several with opaque names.
export default defineBatch([
  {
    id: "es-login-01",
    lang: "es",
    html: `
      <main>
        <h1>Accede a tu cuenta</h1>
        <p>Introduce tus datos para entrar en el portal de socios.</p>
        <form action="/acceso" method="post">
          <label for="campo1">Nombre de usuario</label>
          <input id="campo1" name="c_1" type="text">
          <label for="campo2">Contraseña</label>
          <input id="campo2" name="c_2" type="password">
          <label><input type="checkbox" name="c_3"> Mantener la sesión abierta</label>
          <button type="submit">Entrar</button>
          <a href="/recuperar">¿Has olvidado la contraseña?</a>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#campo1": "username", "#campo2": "currentPassword" },
    },
  },
  {
    id: "es-signup-02",
    lang: "es",
    html: `
      <form action="/alta" method="post">
        <h1>Crea tu cuenta</h1>
        <p>Es gratis y solo tarda un minuto.</p>
        <div><label for="f_01">Nombre</label>
          <input id="f_01" name="f_01" type="text" autocomplete="given-name"></div>
        <div><label for="f_02">Apellidos</label>
          <input id="f_02" name="f_02" type="text" autocomplete="family-name"></div>
        <div><label for="f_03">Correo electrónico</label>
          <input id="f_03" name="f_03" type="email" autocomplete="email"></div>
        <div><label for="f_04">Contraseña</label>
          <input id="f_04" name="f_04" type="password" autocomplete="new-password"></div>
        <div><label for="f_05">Repite la contraseña</label>
          <input id="f_05" name="f_05" type="password" autocomplete="new-password"></div>
        <label><input type="checkbox" name="f_06"> Acepto las condiciones del servicio</label>
        <button type="submit">Crear cuenta</button>
      </form>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#f_01": "givenName",
        "#f_02": "familyName",
        "#f_03": "email",
        "#f_04": "newPassword",
        "#f_05": "confirmPassword",
      },
    },
  },
  {
    id: "es-change-03",
    lang: "es",
    html: `
      <h1>Cambiar contraseña</h1>
      <p>Por seguridad, elige una contraseña que no uses en otros sitios.</p>
      <form action="/cuenta/clave" method="post">
        <label for="a1">Contraseña actual</label>
        <input id="a1" name="a1" type="password">
        <label for="a2">Contraseña nueva</label>
        <input id="a2" name="a2" type="password">
        <label for="a3">Repite la contraseña nueva</label>
        <input id="a3" name="a3" type="password">
        <button type="submit">Guardar cambios</button>
      </form>`,
    expect: {
      intent: "change-password",
      fields: {
        "#a1": "currentPassword",
        "#a2": "newPassword",
        "#a3": "confirmPassword",
      },
    },
  },
  {
    id: "fr-login-01",
    lang: "fr",
    html: `
      <header>
        <form role="search" action="/recherche">
          <input id="q" name="q" type="search" placeholder="Rechercher sur le site">
          <button>Rechercher</button>
        </form>
      </header>
      <main>
        <h1>Connexion à votre espace</h1>
        <form action="/connexion" method="post">
          <input id="ident" name="ident" type="email" placeholder="Adresse e-mail">
          <input id="secret" name="secret" type="password" placeholder="Mot de passe">
          <button type="submit">Se connecter</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#q": "mustNotFill",
        "#ident": "email",
        "#secret": "currentPassword",
      },
    },
  },
  {
    id: "fr-signup-02",
    lang: "fr",
    html: `
      <section>
        <h1>Créer un compte</h1>
        <p>Quelques informations et c'est parti.</p>
        <div><label for="courriel">Adresse e-mail</label>
          <input id="courriel" name="courriel" type="email"></div>
        <div><label for="tel">Numéro de téléphone</label>
          <input id="tel" name="tel" type="tel"></div>
        <div><label for="mdp">Mot de passe</label>
          <input id="mdp" name="mdp" type="password"></div>
        <div style="display:none"><label for="piege">Ne pas remplir ce champ</label>
          <input id="piege" name="piege" type="text" tabindex="-1" autocomplete="off"></div>
        <button type="button">Créer mon compte</button>
      </section>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#courriel": "email",
        "#tel": "phone",
        "#mdp": "newPassword",
        "#piege": "mustNotFill",
      },
    },
  },
  {
    id: "fr-code-03",
    lang: "fr",
    html: `
      <main>
        <h1>Saisir le code de vérification</h1>
        <p>Nous avons envoyé un code à six chiffres sur votre téléphone.</p>
        <form action="/verification" method="post">
          <label for="code">Code reçu par SMS</label>
          <input id="code" name="code" type="text" inputmode="numeric" maxlength="6"
            autocomplete="one-time-code">
          <button type="submit">Valider</button>
        </form>
        <p><a href="/verification/renvoyer">Renvoyer le code</a></p>
      </main>`,
    expect: { intent: "one-time-code", fields: { "#code": "totp" } },
  },
  {
    id: "pt-login-01",
    lang: "pt",
    html: `
      <main>
        <h1>Acesse sua conta</h1>
        <p>Bem-vindo de volta ao nosso portal.</p>
        <form action="/entrar" method="post">
          <label for="u1">Usuário</label>
          <input id="u1" name="u1" type="text">
          <label for="u2">Senha</label>
          <input id="u2" name="u2" type="password">
          <button type="submit">Entrar</button>
        </form>
        <p><a href="/esqueci">Esqueci minha senha</a></p>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#u1": "username", "#u2": "currentPassword" },
    },
  },
  {
    id: "pt-address-02",
    lang: "pt",
    html: `
      <form action="/cadastro" method="post">
        <h1>Complete seu cadastro</h1>
        <p>Precisamos destes dados para emitir a nota fiscal.</p>
        <label for="nome">Nome completo</label>
        <input id="nome" name="nome" type="text">
        <label for="rua">Endereço</label>
        <input id="rua" name="rua" type="text">
        <label for="cidade">Cidade</label>
        <input id="cidade" name="cidade" type="text">
        <label for="uf">Estado</label>
        <select id="uf" name="uf">
          <option>São Paulo</option>
          <option>Rio de Janeiro</option>
          <option>Minas Gerais</option>
        </select>
        <label for="cep">CEP</label>
        <input id="cep" name="cep" type="text" inputmode="numeric">
        <label for="pais">País</label>
        <select id="pais" name="pais">
          <option>Brasil</option>
          <option>Portugal</option>
          <option>Argentina</option>
        </select>
        <button type="submit">Salvar</button>
      </form>`,
    expect: {
      intent: "identity",
      fields: {
        "#nome": "fullName",
        "#rua": "addressLine1",
        "#cidade": "city",
        "#uf": "region",
        "#cep": "postalCode",
        "#pais": "country",
      },
    },
  },
  {
    id: "it-login-01",
    lang: "it",
    html: `
      <main>
        <h1>Accedi</h1>
        <p>Inserisci i tuoi dati per entrare nell'area riservata.</p>
        <form action="/accesso" method="post">
          <p><label>Indirizzo e-mail
            <input id="m_1" name="m_1" type="email"></label></p>
          <p><label>Password
            <input id="m_2" name="m_2" type="password"></label></p>
          <button type="submit">Entra</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#m_1": "email", "#m_2": "currentPassword" },
    },
  },
  {
    id: "it-change-02",
    lang: "it",
    html: `
      <main>
        <h1>Imposta una nuova password</h1>
        <p>Il link ricevuto è valido per un'ora. Scegli una password che non hai mai usato.</p>
        <form action="/reimposta" method="post">
          <label for="n1">Nuova password</label>
          <input id="n1" name="n1" type="password">
          <label for="n2">Ripeti la nuova password</label>
          <input id="n2" name="n2" type="password">
          <button type="submit">Salva la password</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-up",
      fields: { "#n1": "newPassword", "#n2": "confirmPassword" },
    },
  },
]);
