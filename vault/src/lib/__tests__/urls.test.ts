import { describe, expect, it } from "vitest";
import { hostLabel, normalizeShortcut, normalizeWebUrl } from "../urls";

describe("normalizeWebUrl", () => {
  it("adds https when the protocol is missing", () => {
    expect(normalizeWebUrl("example.com/app")).toBe("https://example.com/app");
  });

  it("keeps http and https addresses", () => {
    expect(normalizeWebUrl("https://mail.example.com")).toBe("https://mail.example.com/");
    expect(normalizeWebUrl("http://localhost:4173")).toBe("http://localhost:4173/");
  });

  it("rejects dangerous or empty addresses", () => {
    expect(normalizeWebUrl("")).toBeNull();
    expect(normalizeWebUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeWebUrl("data:text/html,hi")).toBeNull();
    expect(normalizeWebUrl("file:///etc/passwd")).toBeNull();
  });
});

describe("normalizeShortcut", () => {
  it("accepts app URL schemes", () => {
    expect(normalizeShortcut("maps://")).toBe("maps://");
    expect(normalizeShortcut("whatsapp://send")).toBe("whatsapp://send");
  });

  it("rejects web addresses and blocked schemes", () => {
    expect(normalizeShortcut("https://example.com")).toBeNull();
    expect(normalizeShortcut("javascript:alert(1)")).toBeNull();
    expect(normalizeShortcut("not-a-scheme")).toBeNull();
  });
});

describe("hostLabel", () => {
  it("strips www from the host", () => {
    expect(hostLabel("https://www.example.com/path")).toBe("example.com");
  });
});
