import { describe, expect, test } from "bun:test";
import { fileExtension, fileTypeStyle } from "./file-type-icon";

describe("fileTypeStyle", () => {
  test("picks the style from the extension first", () => {
    expect(fileTypeStyle("report.PDF", "application/octet-stream").label).toBe("PDF");
    expect(fileTypeStyle("items.csv", "text/plain").label).toBe("Spreadsheet");
    expect(fileTypeStyle("script.py", "text/plain").label).toBe("Code");
    expect(fileTypeStyle("notes.md", "text/plain").label).toBe("Markdown");
  });

  test("falls back to the content type, then to a plain file", () => {
    expect(fileTypeStyle("clip", "video/mp4").label).toBe("Video");
    expect(fileTypeStyle("photo", "image/png").label).toBe("Image");
    expect(fileTypeStyle("blob.bin", "application/octet-stream").label).toBe("File");
  });
});

describe("fileExtension", () => {
  test("ignores dotfiles and names without an extension", () => {
    expect(fileExtension("archive.tar.GZ")).toBe("gz");
    expect(fileExtension(".env")).toBe("");
    expect(fileExtension("Makefile")).toBe("");
  });
});
