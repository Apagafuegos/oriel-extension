import { defineBatch } from "../corpus/batch.ts";

// Blind holdout batch: Polish, Russian and Turkish pages, written without looking at the engine.
export default defineBatch([
  {
    id: "pl-hold-51",
    lang: "pl",
    html: `
      <section>
        <h1>Zaloguj się do swojego konta</h1>
        <form action="/zaloguj" method="post">
          <div><label for="login">Adres e-mail</label>
            <input id="login" name="login" type="email" autocomplete="email"></div>
          <div style="position:absolute;left:-9999px" aria-hidden="true">
            <label for="login2">Adres e-mail (ponownie)</label>
            <input id="login2" name="login2" type="text" tabindex="-1"></div>
          <div><label for="haslo">Hasło</label>
            <input id="haslo" name="haslo" type="password" autocomplete="current-password"></div>
          <label><input type="checkbox" name="zapamietaj"> Zapamiętaj mnie na tym urządzeniu</label>
          <button type="submit">Zaloguj</button>
        </form>
      </section>`,
    expect: {
      intent: "sign-in",
      fields: { "#login": "email", "#login2": "mustNotFill", "#haslo": "currentPassword" },
    },
  },
  {
    id: "pl-hold-52",
    lang: "pl",
    html: `
      <form action="/rejestracja" method="post">
        <h1>Załóż konto</h1>
        <p>Rejestracja jest darmowa i zajmuje mniej niż minutę.</p>
        <p><label>Imię <input id="imie" name="imie" autocomplete="given-name"></label></p>
        <p><label>Nazwisko <input id="nazwisko" name="nazwisko" autocomplete="family-name"></label></p>
        <p><label>E-mail <input id="mail" name="mail" type="email" autocomplete="email"></label></p>
        <p><label>Hasło
          <input id="haslo1" name="haslo1" type="password" autocomplete="new-password"></label></p>
        <p><label>Powtórz hasło
          <input id="haslo2" name="haslo2" type="password" autocomplete="new-password"></label></p>
        <p><label><input type="checkbox" name="regulamin"> Akceptuję regulamin serwisu</label></p>
        <button type="submit">Utwórz konto</button>
      </form>`,
    expect: {
      intent: "sign-up",
      fields: {
        ...{ "#imie": "givenName", "#nazwisko": "familyName" },
        ...{ "#mail": "email", "#haslo1": "newPassword" },
        ...{ "#haslo2": "confirmPassword" },
      },
    },
  },
  {
    id: "pl-hold-53",
    lang: "pl",
    html: `
      <form action="/ustawienia/haslo" method="post">
        <h2>Zmiana hasła</h2>
        <p>Po zapisaniu nowego hasła pozostaniesz zalogowany.</p>
        <table>
          <tr><td><label for="stare">Obecne hasło</label></td>
            <td><input id="stare" name="stare" type="password" autocomplete="current-password"></td></tr>
          <tr><td><label for="nowe">Nowe hasło</label></td>
            <td><input id="nowe" name="nowe" type="password" autocomplete="new-password"></td></tr>
          <tr><td><label for="powtorz">Powtórz nowe hasło</label></td>
            <td><input id="powtorz" name="powtorz" type="password" autocomplete="new-password"></td></tr>
        </table>
        <button type="submit">Zapisz hasło</button>
      </form>`,
    expect: {
      intent: "change-password",
      fields: {
        ...{ "#stare": "currentPassword", "#nowe": "newPassword" },
        ...{ "#powtorz": "confirmPassword" },
      },
    },
  },
  {
    id: "pl-hold-54",
    lang: "pl",
    html: `
      <form action="/weryfikacja" method="post">
        <h1>Potwierdź kod</h1>
        <p>Wysłaliśmy sześciocyfrowy kod na Twój telefon.</p>
        <div role="group" aria-label="Kod weryfikacyjny">
          <input id="k1" inputmode="numeric" maxlength="1" aria-label="Cyfra 1">
          <input id="k2" inputmode="numeric" maxlength="1" aria-label="Cyfra 2">
          <input id="k3" inputmode="numeric" maxlength="1" aria-label="Cyfra 3">
          <input id="k4" inputmode="numeric" maxlength="1" aria-label="Cyfra 4">
          <input id="k5" inputmode="numeric" maxlength="1" aria-label="Cyfra 5">
          <input id="k6" inputmode="numeric" maxlength="1" aria-label="Cyfra 6">
        </div>
        <button type="submit">Potwierdź</button>
      </form>`,
    expect: {
      intent: "one-time-code",
      fields: {
        ...{ "#k1": "totp", "#k2": "totp", "#k3": "totp" },
        ...{ "#k4": "totp", "#k5": "totp", "#k6": "totp" },
      },
    },
  },
  {
    id: "ru-hold-51",
    lang: "ru",
    html: `
      <div class="login-box">
        <h1>Вход в личный кабинет</h1>
        <p>Введите данные, указанные при регистрации.</p>
        <div class="row"><input id="f_01" name="f_01" type="text" placeholder="Логин или e-mail"></div>
        <div class="row"><input id="f_02" name="f_02" type="password" placeholder="Пароль"></div>
        <div class="row"><label><input type="checkbox" name="f_03"> Чужой компьютер</label></div>
        <button>Войти</button>
      </div>`,
    expect: { intent: "sign-in", fields: { "#f_01": "username", "#f_02": "currentPassword" } },
  },
  {
    id: "ru-hold-52",
    lang: "ru",
    html: `
      <header>
        <form role="search" action="/poisk">
          <label for="poisk">Поиск по сайту</label>
          <input id="poisk" name="poisk" type="search" placeholder="Что найти?">
          <button>Найти</button>
        </form>
      </header>
      <form action="/vhod" method="post">
        <h1>Вход</h1>
        <span id="lbl-ident">Email или имя пользователя</span>
        <input id="ident" name="ident" type="text" aria-labelledby="lbl-ident" autocomplete="username">
        <div style="display:none"><input id="skryty" name="parol" type="password" tabindex="-1"></div>
        <button type="submit">Далее</button>
      </form>`,
    expect: {
      intent: "sign-in",
      fields: { "#poisk": "mustNotFill", "#ident": "username", "#skryty": "mustNotFill" },
      steps: ["username", "currentPassword"],
    },
  },
  {
    id: "ru-hold-53",
    lang: "ru",
    html: `
      <form action="/oplata" method="post">
        <h2>Оплата картой</h2>
        <p>Деньги не списываются до подтверждения заказа.</p>
        <div><label for="karta-imya">Имя на карте</label>
          <input id="karta-imya" name="karta_imya"></div>
        <div><label for="karta-nomer">Номер карты</label>
          <input id="karta-nomer" name="karta_nomer" inputmode="numeric" maxlength="19"></div>
        <div><label for="karta-mm">Месяц</label><input id="karta-mm" name="mm" maxlength="2">
          <label for="karta-yy">Год</label><input id="karta-yy" name="yy" maxlength="2"></div>
        <div><label for="karta-cvc">Код CVC</label>
          <input id="karta-cvc" name="cvc" type="password" inputmode="numeric" maxlength="3"></div>
        <div><label for="promo">Промокод</label><input id="promo" name="promo"></div>
        <button type="submit">Оплатить</button>
      </form>`,
    expect: {
      intent: "payment",
      fields: {
        ...{ "#karta-imya": "cardholder", "#karta-nomer": "cardNumber" },
        ...{ "#karta-mm": "cardExpMonth", "#karta-yy": "cardExpYear" },
        ...{ "#karta-cvc": "cardCvv", "#promo": "mustNotFill" },
      },
    },
  },
  {
    id: "ru-hold-54",
    lang: "ru",
    html: `
      <section>
        <h2>Адрес доставки</h2>
        <p>Курьер привезёт заказ в течение двух дней.</p>
        <div><label for="a_01">Индекс</label><input id="a_01" name="a_01" inputmode="numeric"></div>
        <div><label for="a_02">Город</label><input id="a_02" name="a_02"></div>
        <div><label for="a_03">Улица, дом, квартира</label><input id="a_03" name="a_03"></div>
        <div><label for="a_04">Страна</label>
          <select id="a_04" name="a_04"><option>Россия</option><option>Казахстан</option>
            <option>Беларусь</option></select></div>
        <div><label for="a_05">Комментарий курьеру</label><input id="a_05" name="a_05"></div>
        <button>Сохранить адрес</button>
      </section>`,
    expect: {
      intent: "identity",
      fields: {
        ...{ "#a_01": "postalCode", "#a_02": "city" },
        ...{ "#a_03": "addressLine1", "#a_04": "country" },
        ...{ "#a_05": "mustNotFill" },
      },
    },
  },
  {
    id: "tr-hold-51",
    lang: "tr",
    html: `
      <h1>Hesabınıza giriş yapın</h1>
      <auth-card id="panel">
        <template shadowrootmode="open">
          <h2>Üye girişi</h2>
          <label for="kullanici">Kullanıcı adı</label>
          <input id="kullanici" name="kullanici" type="text" autocomplete="username">
          <label for="sifre">Şifre</label>
          <input id="sifre" name="sifre" type="password" autocomplete="current-password">
          <button type="button">Giriş</button>
        </template>
      </auth-card>`,
    expect: {
      intent: "sign-in",
      fields: { "#panel >>> #kullanici": "username", "#panel >>> #sifre": "currentPassword" },
    },
  },
  {
    id: "tr-hold-52",
    lang: "tr",
    html: `
      <form action="/kayit" method="post">
        <h1>Kayıt ol</h1>
        <div><label for="eposta">E-posta adresi</label>
          <input id="eposta" name="eposta" type="email" autocomplete="email"></div>
        <div><label for="kadi">Kullanıcı adı</label>
          <input id="kadi" name="kadi" type="text" autocomplete="username"></div>
        <div><input id="telefon" name="telefon" type="tel" aria-label="Cep telefonu"></div>
        <div><label for="sifre1">Şifre</label>
          <input id="sifre1" name="sifre1" type="password" autocomplete="new-password"></div>
        <div><label for="sifre2">Şifre (tekrar)</label>
          <input id="sifre2" name="sifre2" type="password" autocomplete="new-password"></div>
        <label><input type="checkbox" name="sozlesme"> Üyelik sözleşmesini okudum</label>
        <button type="submit">Hesap oluştur</button>
      </form>`,
    expect: {
      intent: "sign-up",
      fields: {
        ...{ "#eposta": "email", "#kadi": "username" },
        ...{ "#telefon": "phone", "#sifre1": "newPassword" },
        ...{ "#sifre2": "confirmPassword" },
      },
    },
  },
  {
    id: "tr-hold-53",
    lang: "tr",
    html: `
      <form action="/hesap/sifre" method="post">
        <h2>Şifre değiştir</h2>
        <p>Yeni şifreniz en az sekiz karakter olmalıdır.</p>
        <label for="eski">Mevcut şifre</label>
        <input id="eski" name="eski" type="password" autocomplete="current-password">
        <label for="yeni">Yeni şifre</label>
        <input id="yeni" name="yeni" type="password" autocomplete="new-password">
        <label for="yeni2">Yeni şifre (tekrar)</label>
        <input id="yeni2" name="yeni2" type="password" autocomplete="new-password">
        <div style="height:0;overflow:hidden">
          <label for="eposta-dogrula">E-posta adresi</label>
          <input id="eposta-dogrula" name="eposta_dogrula" type="email" tabindex="-1">
        </div>
        <button type="submit">Şifreyi güncelle</button>
      </form>`,
    expect: {
      intent: "change-password",
      fields: {
        ...{ "#eski": "currentPassword", "#yeni": "newPassword" },
        ...{ "#yeni2": "confirmPassword", "#eposta-dogrula": "mustNotFill" },
      },
    },
  },
  {
    id: "tr-hold-54",
    lang: "tr",
    html: `
      <aside>
        <form action="/bulten" method="post">
          <h2>Bültenimize katılın</h2>
          <p>Kampanyaları ilk siz öğrenin.</p>
          <label for="bulten">E-posta</label><input id="bulten" name="bulten" type="email">
          <button type="submit">Abone ol</button>
        </form>
      </aside>
      <main>
        <form action="/giris" method="post">
          <h1>Hesabınıza giriş yapın</h1>
          <label for="giris-eposta">E-posta</label>
          <input id="giris-eposta" name="eposta" type="email" autocomplete="email">
          <label for="giris-sifre">Şifre</label>
          <input id="giris-sifre" name="sifre" type="password" autocomplete="current-password">
          <button type="submit">Giriş yap</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#bulten": "mustNotFill",
        "#giris-eposta": "email",
        "#giris-sifre": "currentPassword",
      },
    },
  },
]);
