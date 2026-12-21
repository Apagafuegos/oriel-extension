import { defineBatch } from "../../corpus/batch.ts";

// German, Dutch, Polish, Russian and Turkish pages. Most names are opaque, so only the text speaks.
export default defineBatch([
  {
    id: "de-login-01",
    lang: "de",
    html: `
      <header>
        <form role="search" action="/suche" method="get">
          <label for="suche">Suche</label>
          <input id="suche" name="q" type="search" placeholder="Nach Artikeln suchen">
          <button type="submit">Suchen</button>
        </form>
      </header>
      <main>
        <h1>Anmelden</h1>
        <p>Bitte melden Sie sich mit Ihren Zugangsdaten an.</p>
        <form action="/anmelden" method="post">
          <div>
            <label for="benutzer">Benutzername</label>
            <input id="benutzer" name="f_01" type="text">
          </div>
          <div>
            <label for="kennwort">Kennwort</label>
            <input id="kennwort" name="f_02" type="password">
          </div>
          <label><input name="f_03" type="checkbox"> Angemeldet bleiben</label>
          <button type="submit">Anmelden</button>
          <a href="/kennwort-vergessen">Kennwort vergessen?</a>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#suche": "mustNotFill", "#benutzer": "username", "#kennwort": "currentPassword" },
    },
  },
  {
    id: "de-signup-02",
    lang: "de",
    html: `
      <main>
        <h1>Neues Konto anlegen</h1>
        <p>Mit einem Konto können Sie Ihre Bestellungen verfolgen.</p>
        <form action="/konto/neu" method="post">
          <fieldset>
            <legend>Ihre Angaben</legend>
            <p><label for="vn">Vorname</label>
              <input id="vn" name="f_11" type="text"></p>
            <p><label for="nn">Nachname</label>
              <input id="nn" name="f_12" type="text"></p>
            <p><label for="mail">E-Mail-Adresse</label>
              <input id="mail" name="f_13" type="email"></p>
          </fieldset>
          <fieldset>
            <legend>Zugangsdaten</legend>
            <p><label for="pw1">Passwort</label>
              <input id="pw1" name="f_14" type="password"></p>
            <p style="font-size:12px">Mindestens zehn Zeichen, mit Zahlen und Sonderzeichen.</p>
            <p><label for="pw2">Passwort wiederholen</label>
              <input id="pw2" name="f_15" type="password"></p>
          </fieldset>
          <button type="submit">Konto anlegen</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#vn": "givenName",
        "#nn": "familyName",
        "#mail": "email",
        "#pw1": "newPassword",
        "#pw2": "confirmPassword",
      },
    },
  },
  {
    id: "nl-login-01",
    lang: "nl",
    html: `
      <main>
        <h1>Inloggen</h1>
        <section aria-labelledby="titel">
          <h2 id="titel">Mijn account</h2>
          <p>Log in met het e-mailadres van je account.</p>
          <div>
            <label for="mail">E-mailadres</label>
            <input id="mail" name="f_21" type="email">
          </div>
          <div>
            <label for="ww">Wachtwoord</label>
            <input id="ww" name="f_22" type="password">
          </div>
          <button type="button">Inloggen</button>
          <p><a href="/wachtwoord-vergeten">Wachtwoord vergeten?</a></p>
        </section>
      </main>`,
    expect: { intent: "sign-in", fields: { "#mail": "email", "#ww": "currentPassword" } },
  },
  {
    id: "nl-change-02",
    lang: "nl",
    html: `
      <form action="/instellingen/wachtwoord" method="post">
        <h1>Wachtwoord wijzigen</h1>
        <p>Kies een wachtwoord dat je nog niet eerder gebruikt hebt.</p>
        <div>
          <label for="oud">Huidig wachtwoord</label>
          <input id="oud" name="f_31" type="password">
        </div>
        <div>
          <label for="nieuw">Nieuw wachtwoord</label>
          <input id="nieuw" name="f_32" type="password">
        </div>
        <div>
          <label for="nogmaals">Herhaal nieuw wachtwoord</label>
          <input id="nogmaals" name="f_33" type="password">
        </div>
        <button type="submit">Wijzigen</button>
      </form>`,
    expect: {
      intent: "change-password",
      fields: {
        "#oud": "currentPassword",
        "#nieuw": "newPassword",
        "#nogmaals": "confirmPassword",
      },
    },
  },
  {
    id: "pl-login-01",
    lang: "pl",
    html: `
      <form action="/zaloguj" method="post">
        <h1>Zaloguj się do serwisu</h1>
        <table>
          <tr>
            <td><label for="login">Login</label></td>
            <td><input id="login" name="f_41" type="text"></td>
          </tr>
          <tr>
            <td><label for="haslo">Hasło</label></td>
            <td><input id="haslo" name="f_42" type="password"></td>
          </tr>
        </table>
        <p><button type="submit">Zaloguj</button></p>
        <p><a href="/reset">Nie pamiętam hasła</a></p>
      </form>`,
    expect: { intent: "sign-in", fields: { "#login": "username", "#haslo": "currentPassword" } },
  },
  {
    id: "pl-signup-02",
    lang: "pl",
    html: `
      <main>
        <h2>Załóż konto</h2>
        <p>Rejestracja zajmuje mniej niż minutę.</p>
        <form action="/rejestracja" method="post">
          <p><label for="email">Adres e-mail</label>
            <input id="email" name="f_51" type="email"></p>
          <p><label for="tel">Numer telefonu</label>
            <input id="tel" name="f_52" type="tel"></p>
          <p><label for="nowe">Nowe hasło</label>
            <input id="nowe" name="f_53" type="password"></p>
          <p><label for="kod">Kod promocyjny (opcjonalnie)</label>
            <input id="kod" name="f_54" type="text"></p>
          <button type="submit">Zarejestruj się</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#email": "email",
        "#tel": "phone",
        "#nowe": "newPassword",
        "#kod": "mustNotFill",
      },
    },
  },
  {
    id: "ru-login-01",
    lang: "ru",
    html: `
      <main>
        <h1>Вход в личный кабинет</h1>
        <form action="/vhod" method="post">
          <div><input id="l4" name="f_61" type="text" placeholder="Логин"></div>
          <div><input id="p4" name="f_62" type="password" placeholder="Пароль"></div>
          <button type="submit">Войти</button>
        </form>
        <p><a href="/registraciya">Ещё нет аккаунта? Зарегистрируйтесь</a></p>
      </main>`,
    expect: { intent: "sign-in", fields: { "#l4": "username", "#p4": "currentPassword" } },
  },
  {
    id: "ru-code-02",
    lang: "ru",
    html: `
      <form action="/kod" method="post">
        <h1>Подтверждение входа</h1>
        <p>Мы отправили код из шести цифр на номер, указанный в профиле.</p>
        <div>
          <label for="sms">Код из СМС</label>
          <input id="sms" name="f_71" type="text" inputmode="numeric" maxlength="6">
        </div>
        <button type="submit">Подтвердить</button>
        <p><a href="/povtor">Отправить код ещё раз</a></p>
      </form>`,
    expect: { intent: "one-time-code", fields: { "#sms": "totp" } },
  },
  {
    id: "tr-login-01",
    lang: "tr",
    html: `
      <main>
        <h1>Hesabınıza giriş yapın</h1>
        <form action="/giris" method="post">
          <p><label>Kullanıcı adı <input id="kul" name="f_81" type="text"></label></p>
          <p><label>Şifre <input id="sifre" name="f_82" type="password"></label></p>
          <p><button type="submit">Giriş yap</button></p>
        </form>
      </main>`,
    expect: { intent: "sign-in", fields: { "#kul": "username", "#sifre": "currentPassword" } },
  },
  {
    id: "tr-signup-02",
    lang: "tr",
    html: `
      <form action="/kayit" method="post">
        <h1>Hesap oluştur</h1>
        <div>
          <label for="adsoyad">Ad soyad</label>
          <input id="adsoyad" name="f_91" type="text">
        </div>
        <div>
          <label for="eposta">E-posta</label>
          <input id="eposta" name="f_92" type="email">
        </div>
        <div>
          <label for="sifre1">Şifre</label>
          <input id="sifre1" name="f_93" type="password">
        </div>
        <div>
          <label for="sifre2">Şifre (tekrar)</label>
          <input id="sifre2" name="f_94" type="password">
        </div>
        <div style="position:absolute;left:-9999px">
          <label for="bos">Bu alanı boş bırakın</label>
          <input id="bos" name="f_95" type="text" tabindex="-1">
        </div>
        <button type="submit">Kayıt ol</button>
      </form>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#adsoyad": "fullName",
        "#eposta": "email",
        "#sifre1": "newPassword",
        "#sifre2": "confirmPassword",
        "#bos": "mustNotFill",
      },
    },
  },
]);
