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
  /** Wrong password or code, or no such account. The server does not say which. */
  | "AuthenticationFailed"
  | "TooManyAttempts"
  /** Not a URL that can be a server. */
  | "InvalidServer"
  /** The connection to it would not be encrypted. */
  | "InsecureServer"
  /** The server could not be reached. */
  | "Offline"
  /** The browser does not let the extension connect to the server. The user has to allow it. */
  | "AccessNeeded"
  | "ServerError"
  /** The server has ended the session of this device. The vault itself still opens. */
  | "SignInNeeded"
  /** The previous account has changes that its server never got. */
  | "UnsavedChanges"
  /** There is an account with this email already. */
  | "AccountExists"
  /** The server takes no new accounts. */
  | "RegistrationClosed"
  /** Too easy to guess for a master password. */
  | "WeakPassword"
  /** The answer to a password change got lost, so either password may be the right one. */
  | "PasswordUncertain"
  | "WrongCode"
  /** The user confirmed the password too long ago. */
  | "ConfirmationExpired"
  /** The item wants the user to confirm who they are first. */
  | "ConfirmationNeeded"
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
