import { describe, expect, test } from "bun:test";
import type { JSONContent } from "@tiptap/core";
import mammoth from "mammoth";
import { docxFromJson } from "./docx-export";

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: "text",
  text: value,
  marks: marks.map((type) => ({ type })),
});

const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });

/** Exports a document and reads it back through the same converter the viewer uses. */
async function roundTrip(content: JSONContent[]): Promise<string> {
  const bytes = await docxFromJson({ type: "doc", content });
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
  return value;
}

describe("docxFromJson", () => {
  test("keeps headings, inline formatting, and links", async () => {
    const html = await roundTrip([
      { type: "heading", attrs: { level: 2 }, content: [text("Title")] },
      paragraph(text("bold", "bold"), text(" and "), text("italic", "italic")),
      paragraph({
        type: "text",
        text: "site",
        marks: [{ type: "link", attrs: { href: "https://example.com/" } }],
      }),
    ]);

    expect(html).toContain("<h2>Title</h2>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain('<a href="https://example.com/">');
  });

  test("keeps nested lists", async () => {
    const item = (label: string, ...nested: JSONContent[]): JSONContent => ({
      type: "listItem",
      content: [paragraph(text(label)), ...nested],
    });
    const html = await roundTrip([
      {
        type: "bulletList",
        content: [item("one", { type: "orderedList", content: [item("inner")] }), item("two")],
      },
    ]);

    expect(html).toMatch(
      /<ul>.*<li>one.*<ol>.*<li>inner<\/li>.*<\/ol>.*<\/li>.*<li>two<\/li>.*<\/ul>/s,
    );
  });

  test("keeps tables and tolerates an empty document", async () => {
    const cell = (type: string, label: string): JSONContent => ({
      type,
      content: [paragraph(text(label))],
    });
    const html = await roundTrip([
      {
        type: "table",
        content: [
          { type: "tableRow", content: [cell("tableHeader", "A"), cell("tableHeader", "B")] },
          { type: "tableRow", content: [cell("tableCell", "1"), cell("tableCell", "2")] },
        ],
      },
    ]);

    expect(html).toContain("<table>");
    expect(html).toMatch(/<td>(<p>)?1/);
    expect(await roundTrip([])).toBe("");
  });
});
