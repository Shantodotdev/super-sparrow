import { expect, test } from "bun:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { saveAttachmentOptions } from "./attachment-content";

test("the save stays pending during serialization and reports export errors", async () => {
  const client = new QueryClient();
  const save = new MutationObserver(client, saveAttachmentOptions(client, "SS-1"));
  const failure = new Error("Document export failed");
  const result = save.mutate({
    attachment: { id: "file", revision: 2 },
    serialize: async () => {
      expect(save.getCurrentResult().isPending).toBe(true);
      throw failure;
    },
  });

  await expect(result).rejects.toThrow(failure);
  expect(save.getCurrentResult().error).toBe(failure);
  save.reset();
  client.clear();
});
