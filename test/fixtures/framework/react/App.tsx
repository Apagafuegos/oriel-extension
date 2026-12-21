/** @jsxImportSource react */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { submit } from "../app.ts";

/** React owns both values and gives them back to the inputs with every rendering. */
export function Controlled() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit({ username, password });
      }}
    >
      <h1>Sign in to Harbor Library</h1>
      <label htmlFor="user">Username</label>
      <input id="user" value={username} onChange={(event) => setUsername(event.target.value)} />
      <label htmlFor="pass">Password</label>
      <input
        id="pass"
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <button type="submit">Sign in</button>
    </form>
  );
}

/** The application only learns the values once the form is sent, by reading its own refs. */
export function Uncontrolled() {
  const user = useRef<HTMLInputElement>(null);
  const pass = useRef<HTMLInputElement>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit({ username: user.current?.value ?? "", password: pass.current?.value ?? "" });
      }}
    >
      <h1>Acceso a clientes</h1>
      <label htmlFor="user">Nombre de usuario</label>
      <input id="user" ref={user} />
      <label htmlFor="pass">Contraseña</label>
      <input id="pass" type="password" ref={pass} />
      <button type="submit">Iniciar sesión</button>
    </form>
  );
}

/** Groups of four while typing, digits only in the state. */
const group = (digits: string): string => digits.replace(/(\d{4})(?=\d)/g, "$1 ");

export function Formatted() {
  const [cardholder, setCardholder] = useState("");
  const [digits, setDigits] = useState("");
  const [expiry, setExpiry] = useState("");
  const [code, setCode] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit({ cardholder, number: digits, expiry, code });
      }}
    >
      <h1>Kartenzahlung</h1>
      <label htmlFor="cardholder">Karteninhaber</label>
      <input
        id="cardholder"
        value={cardholder}
        onChange={(event) => setCardholder(event.target.value)}
      />
      <label htmlFor="number">Kreditkartennummer</label>
      <input
        id="number"
        value={group(digits)}
        onChange={(event) => setDigits(event.target.value.replace(/\D/g, "").slice(0, 19))}
      />
      <label htmlFor="expiry">Gültig bis</label>
      <input id="expiry" value={expiry} onChange={(event) => setExpiry(event.target.value)} />
      <label htmlFor="code">Prüfziffer</label>
      <input id="code" value={code} onChange={(event) => setCode(event.target.value)} />
      <button type="submit">Zahlen</button>
    </form>
  );
}

function DelayedForm() {
  const [generation, setGeneration] = useState(0);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setGeneration(1), 200);
    return () => clearTimeout(timer);
  }, []);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit({ username, password });
      }}
    >
      <h1>Connexion à mon compte</h1>
      <label htmlFor="user">Nom d'utilisateur</label>
      <input
        key={`user-${generation}`}
        id="user"
        value={username}
        onChange={(event) => setUsername(event.target.value)}
      />
      <label htmlFor="pass">Mot de passe</label>
      <input
        key={`pass-${generation}`}
        id="pass"
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <button type="submit">Se connecter</button>
    </form>
  );
}

export function Delayed() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <DelayedForm /> : <p>Chargement…</p>;
}

export function Dialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  return (
    <>
      <h1>会員ログイン</h1>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        ログイン
      </button>
      <dialog ref={dialog}>
        {open ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit({ username, password });
            }}
          >
            <label htmlFor="user">ユーザー名</label>
            <input
              id="user"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <label htmlFor="pass">ログインパスワード</label>
            <input
              id="pass"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button type="submit">ログイン</button>
          </form>
        ) : null}
      </dialog>
    </>
  );
}

/** React has to notice events that come out of the shadow root to keep this state. */
function ShadowForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit({ username, password });
      }}
    >
      <h1>Acesso à conta</h1>
      <label htmlFor="user">Nome de usuário</label>
      <input id="user" value={username} onChange={(event) => setUsername(event.target.value)} />
      <label htmlFor="pass">Senha</label>
      <input
        id="pass"
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <button type="submit">Entrar</button>
    </form>
  );
}

export function Shadow() {
  const host = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  useEffect(() => {
    const shadow = host.current?.attachShadow({ mode: "open" });
    if (shadow !== undefined) setRoot(shadow);
  }, []);
  return (
    <div id="host" ref={host}>
      {root === null ? null : createPortal(<ShadowForm />, root)}
    </div>
  );
}
