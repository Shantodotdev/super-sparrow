import DOMPurify from "dompurify";
import mammoth from "mammoth";

const allowedTags = [
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "em",
  "u",
  "s",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "a",
  "br",
  "img",
  "blockquote",
  "code",
  "pre",
];

const allowedAttributes = ["href", "src", "alt", "colspan", "rowspan", "target", "rel"];

/** Web links, mail links, in-page anchors, and embedded images; every other address is dropped. */
const allowedAddress = /^(?:https?:|mailto:|#|data:image\/(?:png|jpe?g|gif|bmp|webp);base64,)/i;

let purifier: ReturnType<typeof DOMPurify> | undefined;

/** Builds the sanitizer once, with the hook that locks down links and images. */
function sanitizer(): ReturnType<typeof DOMPurify> {
  if (purifier) return purifier;

  const instance = DOMPurify(window);
  instance.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      node.setAttribute("rel", "noopener noreferrer nofollow");
      node.setAttribute("target", "_blank");
      if (/^data:/i.test(node.getAttribute("href") ?? "")) node.removeAttribute("href");
    }
    // An image may only carry its own bytes, never an address the browser would fetch.
    if (node.tagName === "IMG" && !/^data:image\//i.test(node.getAttribute("src") ?? "")) {
      node.remove();
    }
  });

  purifier = instance;
  return instance;
}

/**
 * Reduces untrusted HTML to basic document structure: no scripts, styles, or style attributes
 * (the production CSP forbids them), links forced to open in a new tab without a referrer, and
 * images only as embedded data.
 */
export function sanitizeDocumentHtml(html: string): string {
  return sanitizer().sanitize(html, {
    ALLOWED_TAGS: allowedTags,
    ALLOWED_ATTR: allowedAttributes,
    ALLOWED_URI_REGEXP: allowedAddress,
    ALLOW_DATA_ATTR: false,
  });
}

/** Converts the bytes of a .docx file to sanitized HTML. */
export async function docxToHtml(bytes: ArrayBuffer): Promise<string> {
  const result = await mammoth.convertToHtml(
    { arrayBuffer: bytes.slice(0) },
    { convertImage: mammoth.images.dataUri },
  );
  return sanitizeDocumentHtml(result.value);
}
