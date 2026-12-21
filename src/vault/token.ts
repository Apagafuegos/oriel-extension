/** 256 random bits, for one use. */
export const newToken = () =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((it) => it.toString(16).padStart(2, "0"))
    .join("");
