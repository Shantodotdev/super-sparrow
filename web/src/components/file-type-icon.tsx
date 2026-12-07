import {
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileJson,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileType,
  FileVideo,
  Presentation,
  type LucideIcon,
} from "lucide-react";

/** How a kind of file looks: its icon and the colors of its icon, tile, and label. */
export type FileTypeStyle = {
  label: string;
  Icon: LucideIcon;
  /** The icon's color. */
  text: string;
  /** A faint wash of the color for the area behind the icon. */
  tint: string;
  /** The extension label's background and text. */
  badge: string;
};

const styles = {
  pdf: {
    label: "PDF",
    Icon: FileText,
    text: "text-[#f87171]",
    tint: "bg-[#f871711a]",
    badge: "bg-[#f8717126] text-[#fca5a5]",
  },
  word: {
    label: "Document",
    Icon: FileText,
    text: "text-[#60a5fa]",
    tint: "bg-[#60a5fa1a]",
    badge: "bg-[#60a5fa26] text-[#93c5fd]",
  },
  sheet: {
    label: "Spreadsheet",
    Icon: FileSpreadsheet,
    text: "text-[#4ade80]",
    tint: "bg-[#4ade801a]",
    badge: "bg-[#4ade8026] text-[#86efac]",
  },
  slides: {
    label: "Presentation",
    Icon: Presentation,
    text: "text-[#fb923c]",
    tint: "bg-[#fb923c1a]",
    badge: "bg-[#fb923c26] text-[#fdba74]",
  },
  markdown: {
    label: "Markdown",
    Icon: FileType,
    text: "text-[#a78bfa]",
    tint: "bg-[#a78bfa1a]",
    badge: "bg-[#a78bfa26] text-[#c4b5fd]",
  },
  text: {
    label: "Text",
    Icon: FileText,
    text: "text-[#cbd5e1]",
    tint: "bg-[#cbd5e114]",
    badge: "bg-[#cbd5e11f] text-[#e2e8f0]",
  },
  code: {
    label: "Code",
    Icon: FileCode,
    text: "text-[#fbbf24]",
    tint: "bg-[#fbbf241a]",
    badge: "bg-[#fbbf2426] text-[#fcd34d]",
  },
  data: {
    label: "Data",
    Icon: FileJson,
    text: "text-[#2dd4bf]",
    tint: "bg-[#2dd4bf1a]",
    badge: "bg-[#2dd4bf26] text-[#5eead4]",
  },
  archive: {
    label: "Archive",
    Icon: FileArchive,
    text: "text-[#d6a46a]",
    tint: "bg-[#d6a46a1a]",
    badge: "bg-[#d6a46a26] text-[#e7c08f]",
  },
  video: {
    label: "Video",
    Icon: FileVideo,
    text: "text-[#f472b6]",
    tint: "bg-[#f472b61a]",
    badge: "bg-[#f472b626] text-[#f9a8d4]",
  },
  audio: {
    label: "Audio",
    Icon: FileMusic,
    text: "text-[#38bdf8]",
    tint: "bg-[#38bdf81a]",
    badge: "bg-[#38bdf826] text-[#7dd3fc]",
  },
  image: {
    label: "Image",
    Icon: FileImage,
    text: "text-[#22d3ee]",
    tint: "bg-[#22d3ee1a]",
    badge: "bg-[#22d3ee26] text-[#67e8f9]",
  },
  other: {
    label: "File",
    Icon: File,
    text: "text-[#9ba9bc]",
    tint: "bg-[#9ba9bc14]",
    badge: "bg-[#9ba9bc1f] text-[#c3ccd9]",
  },
} satisfies Record<string, FileTypeStyle>;

type Kind = keyof typeof styles;

const kindsByExtension: Record<string, Kind> = {
  pdf: "pdf",
  doc: "word",
  docx: "word",
  odt: "word",
  rtf: "word",
  pages: "word",
  xls: "sheet",
  xlsx: "sheet",
  ods: "sheet",
  csv: "sheet",
  tsv: "sheet",
  numbers: "sheet",
  ppt: "slides",
  pptx: "slides",
  odp: "slides",
  key: "slides",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  txt: "text",
  log: "text",
  json: "data",
  jsonl: "data",
  yaml: "data",
  yml: "data",
  toml: "data",
  xml: "data",
  ini: "data",
  env: "data",
  sql: "data",
  zip: "archive",
  tar: "archive",
  gz: "archive",
  tgz: "archive",
  bz2: "archive",
  xz: "archive",
  rar: "archive",
  "7z": "archive",
};

const codeExtensions = new Set([
  "py",
  "js",
  "jsx",
  "ts",
  "tsx",
  "mjs",
  "cjs",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cc",
  "cpp",
  "hpp",
  "cs",
  "rb",
  "php",
  "lua",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "html",
  "css",
  "scss",
  "vue",
  "svelte",
]);

/** The file's extension in lower case, or "" when it has none. */
export function fileExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/** Picks how a file looks from its extension, falling back to its content type. */
export function fileTypeStyle(filename: string, contentType: string): FileTypeStyle {
  const extension = fileExtension(filename);
  const known = kindsByExtension[extension];
  if (known) return styles[known];
  if (codeExtensions.has(extension)) return styles.code;

  const type = contentType.toLowerCase();
  if (type.startsWith("image/")) return styles.image;
  if (type.startsWith("video/")) return styles.video;
  if (type.startsWith("audio/")) return styles.audio;
  if (type === "application/pdf") return styles.pdf;
  if (type.startsWith("text/")) return styles.text;
  return styles.other;
}

/** The colored icon for a file's type. */
export function FileTypeIcon({
  filename,
  contentType,
  className = "size-5",
}: {
  filename: string;
  contentType: string;
  className?: string;
}) {
  const { Icon, text } = fileTypeStyle(filename, contentType);
  return <Icon aria-hidden="true" strokeWidth={1.75} className={`${className} ${text}`} />;
}
