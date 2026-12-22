import type { Page } from "@playwright/test";
import type { WebAuthnOutcome } from "@/src/protocol/messages.ts";
import type { CredentialJson } from "@/src/webauthn/channel.ts";

const base64url = (text: string) => Buffer.from(text).toString("base64url");

/** Made up. The page script does not look at what is inside. */
export const CREATED: CredentialJson = {
  ...{ id: base64url("vault-id"), rawId: base64url("vault-id"), type: "public-key" },
  ...{ authenticatorAttachment: "platform", clientExtensionResults: { credProps: { rk: true } } },
  response: {
    ...{ clientDataJSON: base64url("client data"), authenticatorData: base64url("auth data??>>") },
    ...{ attestationObject: base64url("attestation"), transports: ["internal", "hybrid"] },
    ...{ publicKey: base64url("public key"), publicKeyAlgorithm: -7 },
  },
};
export const SIGNED: CredentialJson = {
  ...{ id: base64url("vault-id"), rawId: base64url("vault-id"), type: "public-key" },
  ...{ authenticatorAttachment: "platform", clientExtensionResults: {} },
  response: {
    ...{ clientDataJSON: base64url("client data"), authenticatorData: base64url("auth data??>>") },
    ...{ signature: base64url("signature"), userHandle: base64url("user") },
  },
};
export const outcomeWith = (credential: CredentialJson): WebAuthnOutcome => ({
  ...{ outcome: "credential", credential: credential as unknown as Record<string, unknown> },
});

/** Stands for the browser's own passkeys. Its answers need no user. */
export async function addAuthenticator(page: Page, isPresent = true) {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("WebAuthn.enable");
  const { authenticatorId } = await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      ...{ protocol: "ctap2", transport: "internal", hasResidentKey: true },
      ...{ hasUserVerification: true, isUserVerified: true },
      automaticPresenceSimulation: isPresent,
    },
  });
  return {
    credentials: async () =>
      (await devtools.send("WebAuthn.getCredentials", { authenticatorId })).credentials.map(
        ({ credentialId }) => Buffer.from(credentialId, "base64").toString("base64url"),
      ),
    setPresent: (enabled: boolean) =>
      devtools.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled }),
  };
}
