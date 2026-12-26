import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { persistQueryCache } from "./persistence";

test("changing accounts clears private queries even when session storage is blocked", () => {
  const globals = globalThis as Record<string, unknown>;
  const original = Object.getOwnPropertyDescriptor(globals, "window");
  const client = new QueryClient();
  globals.window = Object.defineProperty(new EventTarget(), "sessionStorage", {
    get() {
      throw new DOMException("Storage is blocked", "SecurityError");
    },
  });

  try {
    expect(persistQueryCache(client, "first")).toBe(true);
    client.setQueryData(["sessions"], ["device"]);
    expect(persistQueryCache(client, "first")).toBe(true);
    expect(client.getQueryData(["sessions"])).toEqual(["device"]);
    expect(persistQueryCache(client, "second")).toBe(false);
    expect(client.getQueryData(["sessions"])).toBeUndefined();
    expect(persistQueryCache(client, "second")).toBe(true);
  } finally {
    client.clear();
    if (original) Object.defineProperty(globals, "window", original);
    else delete globals.window;
  }
});
