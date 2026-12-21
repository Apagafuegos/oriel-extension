import { defineBatch } from "../../corpus/batch.ts";

// Japanese, Chinese and Korean sign-in pages, ids, and API credential forms.
export default defineBatch([
  {
    id: "ja-login-01",
    lang: "ja",
    html: `
      <main>
        <h1>アカウントにログイン</h1>
        <p>会員番号とパスワードを入力してください。</p>
        <form action="/session" method="post">
          <div>
            <label for="login-id">ログインID</label>
            <input id="login-id" name="f_01" type="text">
          </div>
          <div>
            <label for="login-pass">パスワード</label>
            <input id="login-pass" name="f_02" type="password">
          </div>
          <button type="submit">ログイン</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#login-id": "username", "#login-pass": "currentPassword" },
    },
  },
  {
    id: "ja-login-02",
    lang: "ja",
    html: `
      <div class="entry">
        <h2>ログイン</h2>
        <form action="/auth" method="post">
          <input id="email" name="mail" type="email" placeholder="メールアドレス">
          <input id="pw" name="pass" type="password" placeholder="パスワード">
          <button type="submit">送信</button>
        </form>
      </div>`,
    expect: { intent: "sign-in", fields: { "#email": "email", "#pw": "currentPassword" } },
  },
  {
    id: "zh-login-01",
    lang: "zh",
    html: `
      <section>
        <h1>登录账户</h1>
        <form action="/login" method="post">
          <p><label for="name">用户名</label>
            <input id="name" name="a1" type="text"></p>
          <p><label for="secret">密码</label>
            <input id="secret" name="a2" type="password"></p>
          <p><label><input type="checkbox" name="keep"> 记住我</label></p>
          <button type="submit">登录</button>
        </form>
      </section>`,
    expect: { intent: "sign-in", fields: { "#name": "username", "#secret": "currentPassword" } },
  },
  {
    id: "zh-login-02",
    lang: "zh",
    html: `
      <table>
        <caption>會員登入</caption>
        <tbody>
          <tr>
            <td><label for="acct">電子郵件</label></td>
            <td><input id="acct" name="b1" type="email"></td>
          </tr>
          <tr>
            <td><label for="pw">密碼</label></td>
            <td><input id="pw" name="b2" type="password"></td>
          </tr>
          <tr>
            <td><label for="captcha">圖形驗證碼</label></td>
            <td><input id="captcha" name="b3" type="text" placeholder="請輸入右側數字"></td>
          </tr>
        </tbody>
      </table>
      <div>
        <button type="submit">登入</button>
      </div>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#acct": "email",
        "#pw": "currentPassword",
        "#captcha": "mustNotFill",
      },
    },
  },
  {
    id: "ko-login-01",
    lang: "ko",
    html: `
      <main>
        <h1>로그인</h1>
        <form action="/member/login" method="post">
          <fieldset>
            <div>
              <label for="member-id">아이디</label>
              <input id="member-id" name="c_01" type="text">
            </div>
            <div>
              <label for="member-pw">비밀번호</label>
              <input id="member-pw" name="c_02" type="password">
            </div>
          </fieldset>
          <button type="submit">로그인</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#member-id": "username", "#member-pw": "currentPassword" },
    },
  },
  {
    id: "en-card-31",
    lang: "en",
    html: `
      <form action="/checkout/pay" method="post">
        <h2>Payment</h2>
        <label for="holder">Cardholder name</label>
        <input id="holder" name="holder" type="text" autocomplete="cc-name">
        <label for="number">Card number</label>
        <input id="number" name="number" inputmode="numeric" maxlength="19">
        <label for="month">Expiry month</label>
        <select id="month" name="month">
          <option>01</option>
          <option>02</option>
          <option>03</option>
          <option>04</option>
          <option>05</option>
          <option>06</option>
          <option>07</option>
          <option>08</option>
          <option>09</option>
          <option>10</option>
          <option>11</option>
          <option>12</option>
        </select>
        <label for="year">Expiry year</label>
        <select id="year" name="year">
          <option>2026</option>
          <option>2027</option>
          <option>2028</option>
          <option>2029</option>
        </select>
        <label for="code">Security code</label>
        <input id="code" name="code" type="password" inputmode="numeric" maxlength="4">
        <button type="submit">Pay</button>
      </form>`,
    expect: {
      intent: "payment",
      fields: {
        "#holder": "cardholder",
        "#number": "cardNumber",
        "#month": "cardExpMonth",
        "#year": "cardExpYear",
        "#code": "cardCvv",
      },
    },
  },
  {
    id: "en-card-32",
    lang: "en",
    html: `
      <form action="/pay" method="post">
        <h3>Card details</h3>
        <p>
          <label for="c0">Name on card</label>
          <input id="c0" name="d_01" autocomplete="cc-name">
        </p>
        <p>
          <label for="c1">Card number</label>
          <input id="c1" name="d_02" inputmode="numeric" autocomplete="cc-number">
        </p>
        <p>
          <label for="c2">Expiry date</label>
          <input id="c2" name="d_03" maxlength="7" autocomplete="cc-exp">
        </p>
        <p>
          <label for="c3">CVV</label>
          <input id="c3" name="d_04" type="password" inputmode="numeric" autocomplete="cc-csc">
        </p>
        <p>
          <label for="gift">Gift card code</label>
          <input id="gift" name="d_05">
        </p>
        <button type="submit">Continue</button>
      </form>`,
    expect: {
      intent: "payment",
      fields: {
        "#c0": "cardholder",
        "#c1": "cardNumber",
        "#c2": "cardExpCombined",
        "#c3": "cardCvv",
        "#gift": "mustNotFill",
      },
    },
  },
  {
    id: "en-identity-33",
    lang: "en",
    html: `
      <section aria-labelledby="ship">
        <h2 id="ship">Shipping address</h2>
        <form action="/orders/address" method="post">
          <p><label for="given">First name</label><input id="given" name="e_01"></p>
          <p><label for="family">Last name</label><input id="family" name="e_02"></p>
          <p><label for="org">Company</label><input id="org" name="e_03"></p>
          <p><label for="line1">Address line 1</label>
            <input id="line1" name="e_04"></p>
          <p><label for="line2">Address line 2</label>
            <input id="line2" name="e_05"></p>
          <p><label for="town">City</label><input id="town" name="e_06"></p>
          <p><label for="state">State</label><input id="state" name="e_07"></p>
          <p><label for="zip">ZIP code</label><input id="zip" name="e_08"></p>
          <p>
            <label for="country">Country</label>
            <select id="country" name="e_09">
              <option>United States</option>
              <option>Canada</option>
              <option>Ireland</option>
            </select>
          </p>
          <p><label for="tel">Phone</label><input id="tel" name="e_10" type="tel"></p>
          <button type="submit">Save address</button>
        </form>
      </section>`,
    expect: {
      intent: "identity",
      fields: {
        "#given": "givenName",
        "#family": "familyName",
        "#org": "company",
        "#line1": "addressLine1",
        "#line2": "addressLine2",
        "#town": "city",
        "#state": "region",
        "#zip": "postalCode",
        "#country": "country",
        "#tel": "phone",
      },
    },
  },
  {
    id: "en-api-34",
    lang: "en",
    html: `
      <main>
        <h1>API credentials</h1>
        <p>Create a key pair for the build pipeline.</p>
        <form action="/settings/api" method="post">
          <div>
            <label for="key">API key</label>
            <input id="key" name="f_key" type="text">
          </div>
          <div>
            <label for="secret">API secret</label>
            <input id="secret" name="f_secret" type="password">
          </div>
          <button type="submit">Save</button>
        </form>
      </main>`,
    expect: { intent: "api-key", fields: { "#key": "apiKey", "#secret": "apiSecret" } },
  },
  {
    id: "en-api-35",
    lang: "en",
    html: `
      <div>
        <h2>Access token</h2>
        <form action="/integrations" method="post">
          <label for="token">Access token</label>
          <input id="token" name="g_01" type="text">
          <label for="note">Description</label>
          <textarea id="note" name="g_02" rows="3"></textarea>
          <button type="submit">Connect</button>
        </form>
      </div>`,
    expect: {
      intent: "api-key",
      fields: { "#token": "apiKey", "#note": "mustNotFill" },
    },
  },
]);
