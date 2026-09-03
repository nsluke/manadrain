// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { installFakeExtensionApi, BROWSER_SHAPES, type FakeEnv } from "../test-support/fake-extension-api";

let env: FakeEnv;

afterEach(() => {
  env?.restore();
  vi.resetModules();
});

/**
 * The shim is the single point where Chrome and Firefox differ, so every
 * helper is exercised against both API shapes. On Firefox the `chrome`
 * namespace is callback-style and returns undefined; code that called
 * `.then()`/`.catch()` on that return value threw and aborted the caller.
 */
describe.each(BROWSER_SHAPES)("browser-api on %s", (shape) => {
  beforeEach(() => {
    env = installFakeExtensionApi(shape);
  });

  it("resolves the right namespace without throwing", async () => {
    const { api } = await import("./browser-api");
    expect(api.runtime.id).toBe("test-extension");
  });

  it("sendMessage returns a real promise carrying the response", async () => {
    const { sendMessage } = await import("./browser-api");
    env.setBackgroundHandler((msg, _s, respond) => {
      if (msg.type === "PING") {
        respond({ pong: true });
        return true;
      }
      return undefined;
    });

    const result = await sendMessage<{ pong: boolean }>({ type: "PING" });
    expect(result).toEqual({ pong: true });
  });

  it("sendMessage resolves undefined instead of rejecting when nothing answers", async () => {
    const { sendMessage } = await import("./browser-api");
    // No background handler registered: this is the "receiving end does not
    // exist" case that must never surface as an unhandled rejection.
    await expect(sendMessage({ type: "NOBODY_HOME" })).resolves.toBeUndefined();
  });

  it("storageSet/storageGet round-trip a value", async () => {
    const { storageSet, storageGet } = await import("./browser-api");
    await storageSet({ k: { nested: [1, 2, 3] } });
    expect(await storageGet("k")).toEqual({ k: { nested: [1, 2, 3] } });
  });

  it("storageGet returns an empty object for a missing key", async () => {
    const { storageGet } = await import("./browser-api");
    expect(await storageGet("absent")).toEqual({});
  });

  it("storageRemove deletes the key", async () => {
    const { storageSet, storageRemove, storageGet } = await import("./browser-api");
    await storageSet({ gone: 1 });
    await storageRemove("gone");
    expect(await storageGet("gone")).toEqual({});
  });

  it("queryTabs resolves an array", async () => {
    const { queryTabs } = await import("./browser-api");
    const tabs = await queryTabs({});
    expect(Array.isArray(tabs)).toBe(true);
  });

  it("sendMessageToTab never rejects for a tab with no listener", async () => {
    const { sendMessageToTab } = await import("./browser-api");
    await expect(sendMessageToTab(999, { type: "CARDS_UPDATED", cards: [] })).resolves.toBeUndefined();
  });
});

/**
 * Guards the specific defect: bare `chrome.runtime.sendMessage(...).catch()`.
 * Under the Firefox shape that expression throws a TypeError, so any module
 * still using it fails to load.
 */
describe("Firefox callback-style chrome namespace", () => {
  beforeEach(() => {
    env = installFakeExtensionApi("firefox");
  });

  it("returns undefined from chrome.runtime.sendMessage, so .catch() would throw", () => {
    const ret = (globalThis as any).chrome.runtime.sendMessage({ type: "X" });
    expect(ret).toBeUndefined();
    expect(() => ret.catch(() => {})).toThrow(TypeError);
  });

  it("but the shim's sendMessage is still thenable", async () => {
    const { sendMessage } = await import("./browser-api");
    const ret = sendMessage({ type: "X" });
    expect(typeof ret.then).toBe("function");
    await expect(ret).resolves.toBeUndefined();
  });
});
