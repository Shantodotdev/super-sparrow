import { describe, expect, test } from "bun:test";
import {
  decodeText,
  encodeText,
  fileFormat,
  isEditable,
  parseDelimited,
  serializeDelimited,
} from "./file-formats";

const file = (filename: string, content_type: string) => ({ filename, content_type });

describe("fileFormat", () => {
  test("prefers the extension over the sniffed content type", () => {
    expect(fileFormat(file("notes.md", "text/plain; charset=utf-8"))).toBe("markdown");
    expect(fileFormat(file("data.CSV", "text/plain"))).toBe("csv");
    expect(fileFormat(file("data.tsv", "text/plain"))).toBe("tsv");
    expect(fileFormat(file("report.docx", "application/zip"))).toBe("docx");
    expect(fileFormat(file("spec.pdf", "application/pdf"))).toBe("pdf");
  });

  test("shows code and markup as text", () => {
    for (const name of ["a.ts", "a.go", "a.html", "a.json", "a.yml", "run.sh", "a.log"]) {
      expect(fileFormat(file(name, "application/octet-stream"))).toBe("text");
    }
  });

  test("falls back to the content type", () => {
    expect(fileFormat(file("shot", "image/png"))).toBe("image");
    expect(fileFormat(file("logo.svg", "image/svg+xml"))).toBe("image");
    expect(fileFormat(file("clip.mov", "video/quicktime"))).toBe("video");
    expect(fileFormat(file("a.mp3", "audio/mpeg"))).toBe("audio");
    expect(fileFormat(file("README", "text/plain; charset=utf-8"))).toBe("text");
    expect(fileFormat(file("a.bin", "application/octet-stream"))).toBe("other");
  });

  test("marks only the editable formats", () => {
    expect(isEditable("docx")).toBe(true);
    expect(isEditable("csv")).toBe(true);
    expect(isEditable("pdf")).toBe(false);
    expect(isEditable("image")).toBe(false);
  });
});

describe("parseDelimited", () => {
  test("splits rows and fields", () => {
    const table = parseDelimited("a,b\n1,2\n", ",");
    expect(table.rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(table.trailingNewline).toBe(true);
    expect(table.newline).toBe("\n");
  });

  test("handles quotes, doubled quotes, delimiters, and quoted newlines", () => {
    const table = parseDelimited('name,note\n"Smith, J","said ""hi""\nthere"\n', ",");
    expect(table.rows).toEqual([
      ["name", "note"],
      ["Smith, J", 'said "hi"\nthere'],
    ]);
  });

  test("remembers CRLF and a missing trailing newline", () => {
    const table = parseDelimited("a,b\r\n1,2", ",");
    expect(table.newline).toBe("\r\n");
    expect(table.trailingNewline).toBe(false);
    expect(table.rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  test("keeps empty fields and blank lines", () => {
    expect(parseDelimited("a,,c\n\nx", ",").rows).toEqual([["a", "", "c"], [""], ["x"]]);
    expect(parseDelimited("a,\n", ",").rows).toEqual([["a", ""]]);
  });

  test("parses tab-separated text", () => {
    expect(parseDelimited("a\tb,c\n", "\t").rows).toEqual([["a", "b,c"]]);
  });

  test("parses empty text as no rows", () => {
    expect(parseDelimited("", ",").rows).toEqual([]);
  });
});

describe("serializeDelimited", () => {
  test("round-trips layouts", () => {
    for (const text of [
      "a,b\n1,2\n",
      "a,b\r\n1,2",
      'x,"y, z"\n"q ""r""","line\nbreak"\n',
      "a,,c\n\nx\n",
      '""',
      'value\r\n""',
      "",
    ]) {
      expect(serializeDelimited(parseDelimited(text, ","), ",")).toBe(text);
    }
  });

  test("quotes fields that need it", () => {
    const table = {
      rows: [["a,b", 'c"d', "e\nf", "plain"]],
      newline: "\n" as const,
      trailingNewline: true,
    };
    expect(serializeDelimited(table, ",")).toBe('"a,b","c""d","e\nf",plain\n');
    expect(serializeDelimited({ ...table, rows: [["a\tb", "c,d"]] }, "\t")).toBe('"a\tb"\tc,d\n');
  });
});

describe("text encoding", () => {
  test("strips and restores a byte order mark", () => {
    const bytes = encodeText("héllo", true);
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);

    const decoded = decodeText(bytes.buffer);
    expect(decoded).toEqual({ text: "héllo", bom: true });
    expect(encodeText(decoded.text, decoded.bom)).toEqual(bytes);
  });

  test("leaves text without a mark alone", () => {
    const decoded = decodeText(encodeText("plain", false).buffer);
    expect(decoded).toEqual({ text: "plain", bom: false });
  });
});
