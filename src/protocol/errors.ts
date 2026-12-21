export type ErrorCode =
  /** Not a valid envelope, or the payload does not match its schema. */
  | "Malformed"
  | "TooLarge"
  | "UnknownType"
  /** The sender may not send this message. */
  | "Unauthorized"
  /** Known message without a handler in this build. */
  | "Unsupported"
  | "VaultLocked"
  | "NotFound"
  | "Internal";

/** Thrown by a handler to answer with a specific code. Anything else becomes `Internal`. */
export class ProtocolError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(code);
    this.name = "ProtocolError";
    this.code = code;
  }
}
