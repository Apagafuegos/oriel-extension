import { expect, test } from "./support/installed.ts";
import { outcomeWith, SIGNED } from "./support/passkeys.ts";

// Firefox keeps the objects of a page further apart from those of the extension than Chromium.

const SITE = `<!doctype html><title>Site</title><script>
  const challenge = new Uint8Array([1, 2, 3]);
  var signIn = (more) =>
    navigator.credentials.get({ publicKey: { challenge, ...more } }).then(
      (it) => [it instanceof PublicKeyCredential, it.toJSON(),
        new TextDecoder().decode(it.response.signature)],
      (it) => it.name,
    );
</script>`;

test.describe("webauthn-shim in firefox", () => {
  test.use({ target: "firefox" });

  test("answers the page, or leaves the request to the browser", async ({
    extension: { call, open, press },
    pages,
    url,
  }) => {
    pages.set("shop.pk.test/", SITE);
    pages.set("two.pk.test/", SITE);
    pages.set("shop.pk.test/same", `${SITE}<iframe src="${url("shop.pk.test", "/")}"></iframe>`);
    pages.set("shop.pk.test/other", `${SITE}<iframe src="${url("two.pk.test", "/")}"></iframe>`);
    await press("full");
    await expect.poll(() => call("registered")).toContain("webauthn-main");
    const signed = [true, SIGNED, "signature"];
    /** The browser refuses this at once: the tab is not in front, and the name belongs to others. */
    const options = { rpId: "example.com" };

    const tab = await open(url("shop.pk.test", "/"));
    expect(await call("signIn", tab, options)).toEqual(["NotAllowedError"]);
    expect(await call("signIn", tab, { challenge: 1 })).toEqual(["TypeError"]);
    await call("answerPasskeys", outcomeWith(SIGNED));
    expect(await call("signIn", tab, options)).toEqual([signed]);
    const same = await open(url("shop.pk.test", "/same"));
    expect(await call("signIn", same, options)).toEqual([signed, signed]);
    // Firefox does not tell whether the page permits passkeys in this frame.
    const other = await open(url("shop.pk.test", "/other"));
    expect(await call("signIn", other, options)).toEqual([signed, "NotAllowedError"]);
  });
});
