import { afterEach, describe, expect, test } from "bun:test";
import { ghStatus, isCancelled, mergePullRequest, postComment, setThreadResolved } from "./gh-cli";

type TestWindow = { __TAURI__?: { core?: { invoke?: unknown } } };

function setInvoke(invoke: unknown) {
  (globalThis as unknown as { window: TestWindow }).window = { __TAURI__: { core: { invoke } } };
}

afterEach(() => {
  delete (globalThis as { window?: TestWindow }).window;
});

describe("gh-cli", () => {
  test("refuses to run outside the desktop app", async () => {
    await expect(postComment({ repo: "o/r", prNumber: 1, body: "hi" })).rejects.toThrow(
      "Open the Super Sparrow desktop app to post on GitHub.",
    );
  });

  test("passes the command and camelCase arguments through", async () => {
    const calls: Array<[string, unknown]> = [];
    setInvoke(async (command: string, args: unknown) => {
      calls.push([command, args]);
      return { available: true, authenticated: true, login: "octo", error: null };
    });

    const status = await ghStatus();
    await setThreadResolved({ threadId: "PRRT_1", resolved: true });

    expect(status.login).toBe("octo");
    expect(calls).toEqual([
      ["gh_status", undefined],
      ["gh_thread_resolve", { threadId: "PRRT_1", resolved: true }],
    ]);
  });

  test("turns rejected strings into errors", async () => {
    setInvoke(() => Promise.reject("Validation Failed"));

    const failure = await postComment({ repo: "o/r", prNumber: 1, body: "hi" }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("Validation Failed");
  });

  test("turns objects with a message and unknown values into errors", async () => {
    setInvoke(() => Promise.reject({ message: "boom" }));
    await expect(ghStatus()).rejects.toThrow("boom");

    setInvoke(() => Promise.reject(42));
    await expect(ghStatus()).rejects.toThrow("The GitHub command failed.");
  });

  test("recognises a cancelled confirmation", async () => {
    setInvoke(() => Promise.reject("cancelled"));

    const failure = await mergePullRequest({
      repo: "o/r",
      prNumber: 1,
      sha: "a".repeat(40),
      mergeMethod: "squash",
    }).catch((error: unknown) => error);

    expect(isCancelled(failure)).toBe(true);
    expect(isCancelled(new Error("other"))).toBe(false);
  });
});
