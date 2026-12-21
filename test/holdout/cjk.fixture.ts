import { defineBatch } from "../corpus/batch.ts";

// Japanese, Chinese and Korean pages, written the way a site of each language would write them.
export default defineBatch([
  {
    id: "ja-hold-51",
    lang: "ja",
    html: `
      <main>
        <h1>会員ログイン</h1>
        <p>ご登録のログインIDとパスワードを入力してください。</p>
        <form action="/session" method="post">
          <table>
            <tr>
              <th><label for="login-id">ログインID</label></th>
              <td><input id="login-id" name="f_01" type="text" autocomplete="username"></td>
            </tr>
            <tr>
              <th><label for="login-pass">パスワード</label></th>
              <td><input id="login-pass" name="f_02" type="password" autocomplete="current-password"></td>
            </tr>
          </table>
          <button type="submit">ログイン</button>
          <a href="/reset">パスワードをお忘れの方はこちら</a>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#login-id": "username", "#login-pass": "currentPassword" },
    },
  },
  {
    id: "ja-hold-52",
    lang: "ja",
    html: `
      <section>
        <h1>ログイン</h1>
        <p>メールアドレスまたはユーザー名を入力して、次へお進みください。</p>
        <div>
          <input id="ident" name="ident" type="text" aria-label="メールアドレスまたはユーザー名" autocomplete="username">
          <button type="button">次へ</button>
        </div>
        <div style="display:none">
          <input id="ident-confirm" name="ident_confirm" type="text" tabindex="-1">
        </div>
      </section>`,
    expect: {
      intent: "sign-in",
      fields: { "#ident": "username", "#ident-confirm": "mustNotFill" },
      steps: ["username", "currentPassword"],
    },
  },
  {
    id: "ja-hold-53",
    lang: "ja",
    html: `
      <main>
        <h1>パスワードの変更</h1>
        <p>新しいパスワードは8文字以上で設定してください。</p>
        <form action="/settings/password" method="post">
          <p><label>現在のパスワード <input id="cur" name="p1" type="password" autocomplete="current-password"></label></p>
          <p><label>新しいパスワード <input id="fresh" name="p2" type="password" autocomplete="new-password"></label></p>
          <p><label>新しいパスワード（確認） <input id="fresh2" name="p3" type="password" autocomplete="new-password"></label></p>
          <button type="submit">変更する</button>
        </form>
      </main>`,
    expect: {
      intent: "change-password",
      fields: {
        "#cur": "currentPassword",
        "#fresh": "newPassword",
        "#fresh2": "confirmPassword",
      },
    },
  },
  {
    id: "ja-hold-54",
    lang: "ja",
    html: `
      <main>
        <h2>新規会員登録</h2>
        <form action="/register" method="post">
          <p><input id="fam" name="a1" type="text" placeholder="お名前（姓）" autocomplete="family-name"></p>
          <p><input id="giv" name="a2" type="text" placeholder="お名前（名）" autocomplete="given-name"></p>
          <p><input id="mail" name="a3" type="email" placeholder="メールアドレス" autocomplete="email"></p>
          <p><input id="pw1" name="a4" type="password" placeholder="パスワード" autocomplete="new-password"></p>
          <p><input id="pw2" name="a5" type="password" placeholder="パスワード（確認）" autocomplete="new-password"></p>
          <button type="submit">登録する</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#fam": "familyName",
        "#giv": "givenName",
        "#mail": "email",
        "#pw1": "newPassword",
        "#pw2": "confirmPassword",
      },
    },
  },
  {
    id: "zh-hold-51",
    lang: "zh",
    html: `
      <account-panel id="panel">
        <template shadowrootmode="open">
          <h1>账号登录</h1>
          <p>请使用邮箱或用户名登录。</p>
          <label for="acct">邮箱或用户名</label>
          <input id="acct" name="acct" type="text" autocomplete="username">
          <label for="pwd">登录密码</label>
          <input id="pwd" name="pwd" type="password" autocomplete="current-password">
          <button type="button">登录</button>
        </template>
      </account-panel>`,
    expect: {
      intent: "sign-in",
      fields: { "#panel >>> #acct": "username", "#panel >>> #pwd": "currentPassword" },
    },
  },
  {
    id: "zh-hold-52",
    lang: "zh",
    html: `
      <header>
        <form role="search" action="/search">
          <input id="q" name="q" type="search" placeholder="搜索商品">
          <button type="submit">搜索</button>
        </form>
      </header>
      <form action="/login" method="post">
        <h2>会员登录</h2>
        <div><label for="mail">邮箱地址</label>
          <input id="mail" name="email" type="email" autocomplete="email"></div>
        <div style="position:absolute;left:-9999px">
          <input id="mail2" name="email2" type="text" tabindex="-1"></div>
        <div><label for="pwd">密码</label>
          <input id="pwd" name="password" type="password" autocomplete="current-password"></div>
        <button type="submit">登录</button>
      </form>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#q": "mustNotFill",
        "#mail": "email",
        "#mail2": "mustNotFill",
        "#pwd": "currentPassword",
      },
    },
  },
  {
    id: "zh-hold-53",
    lang: "zh",
    html: `
      <main>
        <h1>簡訊驗證</h1>
        <p>我們已將 6 位數驗證碼傳送至您的手機。</p>
        <form action="/verify" method="post">
          <label for="code">驗證碼</label>
          <input id="code" name="code" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
          <p>沒收到驗證碼？<a href="/resend">重新傳送</a></p>
          <button type="submit">驗證並登入</button>
        </form>
      </main>`,
    expect: { intent: "one-time-code", fields: { "#code": "totp" } },
  },
  {
    id: "zh-hold-54",
    lang: "zh",
    html: `
      <form action="/pay" method="post">
        <h2>信用卡付款</h2>
        <label for="cname">持卡人姓名</label>
        <input id="cname" name="cname" type="text" autocomplete="cc-name">
        <label for="cnum">卡號</label>
        <input id="cnum" name="cnum" type="text" inputmode="numeric" maxlength="19" autocomplete="cc-number">
        <label for="cexp">有效期限（月／年）</label>
        <input id="cexp" name="cexp" type="text" maxlength="5" autocomplete="cc-exp">
        <label for="ccvv">安全碼</label>
        <input id="ccvv" name="ccvv" type="password" inputmode="numeric" maxlength="4" autocomplete="cc-csc">
        <button type="submit">確認付款</button>
      </form>`,
    expect: {
      intent: "payment",
      fields: {
        "#cname": "cardholder",
        "#cnum": "cardNumber",
        "#cexp": "cardExpCombined",
        "#ccvv": "cardCvv",
      },
    },
  },
  {
    id: "ko-hold-51",
    lang: "ko",
    html: `
      <header>
        <form action="/newsletter" method="post">
          <label for="nl">소식 받아보기</label>
          <input id="nl" name="nl_email" type="email">
          <button type="submit">구독하기</button>
        </form>
      </header>
      <main>
        <h1>로그인</h1>
        <form action="/login" method="post">
          <p><label>아이디 <input id="k-id" name="m1" type="text" autocomplete="username"></label></p>
          <p><label>비밀번호 <input id="k-pw" name="m2" type="password" autocomplete="current-password"></label></p>
          <label><input type="checkbox" name="keep"> 로그인 상태 유지</label>
          <button type="submit">로그인</button>
          <a href="/find-password">비밀번호를 잊으셨나요?</a>
        </form>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#nl": "mustNotFill", "#k-id": "username", "#k-pw": "currentPassword" },
    },
  },
  {
    id: "ko-hold-52",
    lang: "ko",
    html: `
      <main>
        <h2>비밀번호 변경</h2>
        <p>영문, 숫자, 특수문자를 포함해 10자 이상으로 입력해 주세요.</p>
        <form action="/mypage/password" method="post">
          <label for="f_01">현재 비밀번호</label>
          <input id="f_01" name="f_01" type="password" autocomplete="current-password">
          <label for="f_02">새 비밀번호</label>
          <input id="f_02" name="f_02" type="password" autocomplete="new-password">
          <label for="f_03">새 비밀번호 확인</label>
          <input id="f_03" name="f_03" type="password" autocomplete="new-password">
          <button type="submit">변경하기</button>
        </form>
      </main>`,
    expect: {
      intent: "change-password",
      fields: { "#f_01": "currentPassword", "#f_02": "newPassword", "#f_03": "confirmPassword" },
    },
  },
  {
    id: "ko-hold-53",
    lang: "ko",
    html: `
      <main>
        <h2>회원가입</h2>
        <form action="/join" method="post">
          <div><label for="j-mail">이메일</label>
            <input id="j-mail" name="email" type="email" autocomplete="email"></div>
          <div>
            <label for="j-pw1">비밀번호</label>
            <input id="j-pw1" name="pw1" type="password" autocomplete="new-password"></div>
          <div>
            <label for="j-pw2">비밀번호 확인</label>
            <input id="j-pw2" name="pw2" type="password" autocomplete="new-password"></div>
          <label><input type="checkbox" name="agree"> 약관에 동의합니다</label>
          <button type="submit">가입하기</button>
        </form>
      </main>`,
    expect: {
      intent: "sign-up",
      fields: { "#j-mail": "email", "#j-pw1": "newPassword", "#j-pw2": "confirmPassword" },
    },
  },
  {
    id: "ko-hold-54",
    lang: "ko",
    html: `
      <main>
        <h2>배송지 입력</h2>
        <form action="/address" method="post">
          <label for="rcpt">받는 분</label>
          <input id="rcpt" name="name" type="text" autocomplete="name">
          <label for="zip">우편번호</label>
          <input id="zip" name="zip" type="text" inputmode="numeric" autocomplete="postal-code">
          <label for="addr1">주소</label>
          <input id="addr1" name="addr1" type="text" autocomplete="address-line1">
          <label for="addr2">상세주소</label>
          <input id="addr2" name="addr2" type="text" autocomplete="address-line2">
          <button type="submit">저장하기</button>
        </form>
      </main>`,
    expect: {
      intent: "identity",
      fields: {
        "#rcpt": "fullName",
        "#zip": "postalCode",
        "#addr1": "addressLine1",
        "#addr2": "addressLine2",
      },
    },
  },
]);
