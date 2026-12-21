/** @jsxImportSource react */
import { useState } from "react";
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
