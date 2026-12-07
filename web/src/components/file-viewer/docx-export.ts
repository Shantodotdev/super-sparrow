import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type ParagraphChild,
} from "docx";
import type { JSONContent } from "@tiptap/core";

type Block = Paragraph | Table;

const headingLevels = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

const listLevels = 9;
const monospace = "Courier New";
const indentStep = 720;
const defaultImageSize = { width: 300, height: 200 };
const maxImageWidth = 600;

/** The numbering definitions every exported document carries: one bullet list, one numbered list. */
function numberingConfig() {
  const levels = (
    format: (typeof LevelFormat)[keyof typeof LevelFormat],
    text: (n: number) => string,
  ) =>
    Array.from({ length: listLevels }, (_, level) => ({
      level,
      format,
      text: text(level),
      alignment: AlignmentType.START,
      style: { paragraph: { indent: { left: indentStep * (level + 1), hanging: 360 } } },
    }));

  return [
    { reference: "bullets", levels: levels(LevelFormat.BULLET, () => "•") },
    { reference: "ordered", levels: levels(LevelFormat.DECIMAL, (level) => `%${level + 1}.`) },
  ];
}

/** Decodes a base64 data URI into its mime type and bytes, or null when it is not one. */
function parseDataUri(uri: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is.exec(uri);
  const mime = match?.[1];
  const data = match?.[2];
  if (!mime || data === undefined) return null;

  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);

  return { mime: mime.toLowerCase(), bytes };
}

/** Reads an image's pixel size from its header; PNG, GIF, and JPEG are understood. */
function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length > 10 && view.getUint32(0) === 0x47494638) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes.length > 4 && view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1] ?? 0;
      const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isFrame) {
        return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      }
      offset += 2 + view.getUint16(offset + 2);
    }
  }
  return null;
}

/** The formats a Word picture can hold, by mime type. */
const imageTypes: Record<string, "png" | "jpg" | "gif" | "bmp"> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/bmp": "bmp",
};

/** An image node as a picture run, or its alt text when the format cannot go in a Word file. */
function imageRun(node: JSONContent): ParagraphChild | null {
  const source = typeof node.attrs?.src === "string" ? node.attrs.src : "";
  const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
  const parsed = parseDataUri(source);
  const type = parsed ? imageTypes[parsed.mime] : undefined;
  if (!parsed || !type) return alt ? new TextRun(alt) : null;

  const natural = imageSize(parsed.bytes) ?? defaultImageSize;
  const ratio = Math.min(1, maxImageWidth / Math.max(natural.width, 1));

  return new ImageRun({
    type,
    data: parsed.bytes,
    transformation: {
      width: Math.max(1, Math.round(natural.width * ratio)),
      height: Math.max(1, Math.round(natural.height * ratio)),
    },
  });
}

/** Turns one text node and its marks into a run, or a link holding that run. */
function textRun(node: JSONContent): ParagraphChild {
  const marks = node.marks ?? [];
  const has = (type: string) => marks.some((mark) => mark.type === type);
  const link = marks.find((mark) => mark.type === "link");
  const href = typeof link?.attrs?.href === "string" ? link.attrs.href : "";

  const run = new TextRun({
    text: node.text ?? "",
    bold: has("bold"),
    italics: has("italic"),
    underline: has("underline") || href ? {} : undefined,
    strike: has("strike"),
    font: has("code") ? monospace : undefined,
    color: href ? "0563C1" : undefined,
  });

  return href ? new ExternalHyperlink({ link: href, children: [run] }) : run;
}

/** Turns the inline content of a block into paragraph children. */
function inlineChildren(nodes: JSONContent[] | undefined): ParagraphChild[] {
  const children: ParagraphChild[] = [];

  for (const node of nodes ?? []) {
    if (node.type === "text") children.push(textRun(node));
    else if (node.type === "hardBreak") children.push(new TextRun({ break: 1 }));
    else if (node.type === "image") {
      const picture = imageRun(node);
      if (picture) children.push(picture);
    }
  }

  return children;
}

/** Where the converter is inside lists: the nesting depth and the ordered list being continued. */
type ListState = { level: number; orderedInstance?: number };

/** Keeps the numbering instance counter for one export, so each numbered list restarts at 1. */
class Converter {
  private nextInstance = 1;
  private quoteDepth = 0;

  /** A paragraph, indented and ruled when it sits inside a block quote. */
  private paragraph(options: IParagraphOptions): Paragraph {
    if (this.quoteDepth === 0) return new Paragraph(options);

    return new Paragraph({
      ...options,
      indent: { left: (indentStep / 2) * this.quoteDepth },
      border: { left: { style: BorderStyle.SINGLE, size: 12, color: "AAAAAA", space: 8 } },
    });
  }

  /** Converts a list of block nodes. */
  blocks(nodes: JSONContent[] | undefined, list?: ListState): Block[] {
    return (nodes ?? []).flatMap((node) => this.block(node, list));
  }

  private block(node: JSONContent, list?: ListState): Block[] {
    switch (node.type) {
      case "paragraph":
        return [this.paragraph({ children: inlineChildren(node.content) })];

      case "heading": {
        const level = Number(node.attrs?.level ?? 1);
        return [
          this.paragraph({
            heading: headingLevels[Math.min(Math.max(level, 1), 6) - 1],
            children: inlineChildren(node.content),
          }),
        ];
      }

      case "bulletList":
      case "orderedList":
        return this.listBlocks(node, list);

      case "blockquote": {
        this.quoteDepth += 1;
        const quoted = this.blocks(node.content, list);
        this.quoteDepth -= 1;
        return quoted;
      }

      case "codeBlock": {
        const text = (node.content ?? []).map((child) => child.text ?? "").join("");
        return text
          .split("\n")
          .map((line) =>
            this.paragraph({ children: [new TextRun({ text: line, font: monospace })] }),
          );
      }

      case "horizontalRule":
        return [
          this.paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "AAAAAA", space: 1 } },
          }),
        ];

      case "table":
        return [this.table(node)];

      case "image":
        return [this.paragraph({ children: inlineChildren([node]) })];

      default:
        return this.blocks(node.content, list);
    }
  }

  private listBlocks(node: JSONContent, parent?: ListState): Block[] {
    const ordered = node.type === "orderedList";
    const level = Math.min(parent ? parent.level + 1 : 0, listLevels - 1);
    const instance = ordered ? (parent?.orderedInstance ?? this.nextInstance++) : undefined;
    const state: ListState = { level, orderedInstance: ordered ? instance : undefined };

    return (node.content ?? []).flatMap((item) => {
      let numbered = false;

      return (item.content ?? []).flatMap((child): Block[] => {
        if (child.type === "paragraph" && !numbered) {
          numbered = true;
          return [
            new Paragraph({
              numbering: { reference: ordered ? "ordered" : "bullets", level, instance },
              children: inlineChildren(child.content),
            }),
          ];
        }
        if (child.type === "bulletList" || child.type === "orderedList") {
          return this.listBlocks(child, state);
        }
        // Later paragraphs of an item sit under its text without a marker of their own.
        return this.blocks([child]);
      });
    });
  }

  private table(node: JSONContent): Table {
    const rows = (node.content ?? []).map(
      (row) =>
        new TableRow({
          tableHeader:
            (row.content ?? []).every((cell) => cell.type === "tableHeader") || undefined,
          children: (row.content ?? []).map((cell) => {
            const content = this.blocks(cell.content);
            return new TableCell({
              columnSpan: Number(cell.attrs?.colspan ?? 1),
              rowSpan: Number(cell.attrs?.rowspan ?? 1),
              children: content.length > 0 ? content : [new Paragraph({})],
            });
          }),
        }),
    );

    return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows });
  }
}

/**
 * Builds a .docx file from a tiptap document: headings, paragraphs, bold, italic, underline,
 * strike, code, links, hard breaks, nested bullet and numbered lists, tables, quotes, rules, and
 * embedded images. Anything else is flattened to its text.
 */
export async function docxFromJson(doc: JSONContent): Promise<Uint8Array<ArrayBuffer>> {
  const children = new Converter().blocks(doc.content);
  const file = new Document({
    numbering: { config: numberingConfig() },
    sections: [{ children: children.length > 0 ? children : [new Paragraph({})] }],
  });

  const blob = await Packer.toBlob(file);
  return new Uint8Array(await blob.arrayBuffer());
}
