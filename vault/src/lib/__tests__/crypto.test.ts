import { describe, expect, it } from "vitest";
import { createVaultSecrets, decryptJson, encryptJson, rewrapVaultKey, unlockVaultKey } from "../crypto";
import { isValidPin } from "../format";

describe("vault crypto", () => {
  it("unlocks with the right PIN and rejects a wrong PIN", async () => {
    const created = await createVaultSecrets("2580");
    const unlocked = await unlockVaultKey("2580", created);
    expect(unlocked).not.toBeNull();
    expect(await unlockVaultKey("0000", created)).toBeNull();
  });

  it("round-trips encrypted JSON and survives a PIN change", async () => {
    const created = await createVaultSecrets("135790");
    const packed = await encryptJson(created.vaultKey, { name: "سفر", url: "https://example.com" });
    const rewrapped = await rewrapVaultKey(created.vaultKey, "2468");
    const unlocked = await unlockVaultKey("2468", { ...created, ...rewrapped });
    expect(unlocked).not.toBeNull();
    expect(await unlockVaultKey("135790", { ...created, ...rewrapped })).toBeNull();
    const restored = await decryptJson<{ name: string; url: string }>(unlocked!, packed.iv, packed.cipher);
    expect(restored).toEqual({ name: "سفر", url: "https://example.com" });
  });
});

describe("isValidPin", () => {
  it("accepts 4 to 8 digits only", () => {
    expect(isValidPin("1234")).toBe(true);
    expect(isValidPin("12345678")).toBe(true);
    expect(isValidPin("123")).toBe(false);
    expect(isValidPin("12ab")).toBe(false);
  });
});
