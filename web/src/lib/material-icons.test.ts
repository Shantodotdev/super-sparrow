import { describe, expect, test } from "bun:test";
import { materialFileIcon, materialFolderIcon } from "./material-icons";

describe("materialFileIcon", () => {
  test("picks by extension, preferring the longest", () => {
    expect(materialFileIcon("src/a.ts")).toBe("typescript.svg");
    expect(materialFileIcon("src/a.tsx")).toBe("react_ts.svg");
    expect(materialFileIcon("server/main.go")).toBe("go.svg");
    expect(materialFileIcon("src/types.d.ts")).toBe("typescript-def.svg");
  });

  test("picks by file name before extension, in any case", () => {
    expect(materialFileIcon("web/package.json")).toBe("nodejs.svg");
    expect(materialFileIcon("README.md")).toBe("readme.svg");
    expect(materialFileIcon("Dockerfile")).toBe("docker.svg");
  });

  test("falls back to the plain file icon", () => {
    expect(materialFileIcon("data/thing.unknownkind")).toBe("file.svg");
    expect(materialFileIcon("constructor")).toBe("file.svg");
  });
});

describe("materialFolderIcon", () => {
  test("uses the folder's name and whether it is open", () => {
    expect(materialFolderIcon("web/src", false)).toBe("folder-src.svg");
    expect(materialFolderIcon("web/src", true)).toBe("folder-src-open.svg");
    expect(materialFolderIcon("zzz", false)).toBe("folder.svg");
  });
});
