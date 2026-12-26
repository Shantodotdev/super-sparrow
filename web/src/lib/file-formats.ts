import type { Attachment } from "./types";

/** How the file viewer shows an attachment. */
export type FileFormat =
  "markdown" | "text" | "csv" | "tsv" | "pdf" | "docx" | "image" | "video" | "audio" | "other";

/** The largest file the server lets the viewer read or save. */
export const maxEditableBytes = 25_000_000;

const textExtensions = new Set([
  "txt",
  "log",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "xml",
  "ini",
  "env",
  "conf",
  "cfg",
  "sql",
  "sh",
  "bash",
  "zsh",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "go",
  "py",
  "rs",
  "rb",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "css",
  "scss",
  "html",
  "htm",
  "vue",
  "svelte",
  "diff",
  "patch",
]);

/** The lowercase extension of a filename without its dot, or "" when it has none. */
function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot + 1).toLowerCase();
}

/**
 * Decides how to show an attachment. The extension wins because the server sniffs content types
 * (Markdown and CSV arrive as `text/plain`, a Word file as `application/zip`); the content type
 * decides when the extension says nothing. Code and markup are only ever shown as plain text.
 */
export function fileFormat(attachment: Pick<Attachment, "filename" | "content_type">): FileFormat {
  const extension = extensionOf(attachment.filename);
  if (extension === "md" || extension === "markdown") return "markdown";
  if (extension === "csv") return "csv";
  if (extension === "tsv") return "tsv";
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  if (textExtensions.has(extension)) return "text";

  const type = attachment.content_type.toLowerCase().split(";")[0]?.trim() ?? "";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "pdf";
  if (type === "text/markdown") return "markdown";
  if (type === "text/csv") return "csv";
  if (type === "text/tab-separated-values") return "tsv";
  if (type.startsWith("text/") || type === "application/json") return "text";
  return "other";
}

/** Whether the viewer can edit files of this format. */
export function isEditable(format: FileFormat): boolean {
  return (
    format === "markdown" ||
    format === "text" ||
    format === "csv" ||
    format === "tsv" ||
    format === "docx"
  );
}

/** Whether the viewer parses the file's bytes, so a size limit applies. */
export function needsContent(format: FileFormat): boolean {
  return !(format === "image" || format === "video" || format === "audio" || format === "other");
}

/** Decoded text and whether it started with a UTF-8 byte order mark. */
export type DecodedText = { text: string; bom: boolean };

/** Decodes UTF-8 bytes, removing a leading byte order mark and remembering it. */
export function decodeText(bytes: ArrayBuffer): DecodedText {
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const bom = text.charCodeAt(0) === 0xfeff;
  return { text: bom ? text.slice(1) : text, bom };
}

/** Encodes text as UTF-8, putting the byte order mark back when the file had one. */
export function encodeText(text: string, bom: boolean): Uint8Array<ArrayBuffer> {
  const body = new TextEncoder().encode(text);
  if (!bom) return body;

  const bytes = new Uint8Array(body.length + 3);
  bytes.set([0xef, 0xbb, 0xbf], 0);
  bytes.set(body, 3);
  return bytes;
}

/** A parsed delimited file: its rows and the layout details needed to write it back unchanged. */
export type DelimitedTable = {
  rows: string[][];
  newline: "\n" | "\r\n";
  trailingNewline: boolean;
};

/** The delimiter of a table format. */
export function delimiterFor(format: "csv" | "tsv"): string {
  return format === "tsv" ? "\t" : ",";
}

/**
 * Parses CSV or TSV text (RFC 4180): quoted fields may hold the delimiter, doubled quotes, and
 * line breaks. Both LF and CRLF end a row; the first line ending found is remembered, and whether
 * the text ended with one, so `serializeDelimited` can reproduce the layout.
 */
export function parseDelimited(text: string, delimiter: string): DelimitedTable {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let rowStarted = false;
  let newline: "\n" | "\r\n" = "\n";
  let sawNewline = false;
  let endedWithNewline = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    endedWithNewline = false;

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field === "") {
      quoted = true;
      rowStarted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
      rowStarted = true;
    } else if (char === "\n" || char === "\r") {
      const crlf = char === "\r" && text[index + 1] === "\n";
      if (!sawNewline) {
        newline = crlf ? "\r\n" : "\n";
        sawNewline = true;
      }
      if (crlf) index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      rowStarted = false;
      endedWithNewline = true;
    } else {
      field += char;
      rowStarted = true;
    }
  }

  if (rowStarted || field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return { rows, newline, trailingNewline: endedWithNewline };
}

/** Quotes a field when it holds the delimiter, a quote, or a line break. */
function quoteField(value: string, delimiter: string): string {
  if (!value.includes(delimiter) && !/["\r\n]/.test(value)) return value;
  return `"${value.replaceAll('"', '""')}"`;
}

/** Writes a table back as CSV or TSV text with the table's line ending and trailing newline. */
export function serializeDelimited(table: DelimitedTable, delimiter: string): string {
  const body = table.rows
    .map((row, index) => {
      const line = row.map((value) => quoteField(value, delimiter)).join(delimiter);
      return !line && !table.trailingNewline && index === table.rows.length - 1 ? '""' : line;
    })
    .join(table.newline);
  return table.trailingNewline && table.rows.length > 0 ? body + table.newline : body;
}
