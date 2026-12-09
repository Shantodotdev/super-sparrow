import manifest from "material-icon-theme/dist/material-icons.json";

const { fileExtensions, fileNames, folderNames, folderNamesExpanded, iconDefinitions } =
  manifest as unknown as Record<string, Record<string, string>> & {
    iconDefinitions: Record<string, { iconPath: string }>;
  };

/** The SVG file in the theme's `icons` folder that draws an icon of the manifest. */
function svgName(icon: string): string {
  const path = iconDefinitions[icon]?.iconPath ?? `${manifest.file}.svg`;
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Looks a name up as written, then in lower case, ignoring inherited object keys. */
function lookup(table: Record<string, string>, name: string): string | undefined {
  for (const key of [name, name.toLowerCase()]) {
    if (Object.hasOwn(table, key)) return table[key];
  }
  return undefined;
}

/**
 * The Material Icon Theme icon for a file, as VS Code picks it: by its name, which may include
 * parent folders such as `.github/dependabot.yml`, then by its longest known extension.
 */
export function materialFileIcon(path: string): string {
  const segments = path.split("/");
  for (let start = 0; start < segments.length; start++) {
    const icon = lookup(fileNames!, segments.slice(start).join("/"));
    if (icon) return svgName(icon);
  }

  const parts = segments[segments.length - 1]!.split(".");
  for (let start = 1; start < parts.length; start++) {
    const icon = lookup(fileExtensions!, parts.slice(start).join("."));
    if (icon) return svgName(icon);
  }

  return svgName(manifest.file);
}

/** The icon for a folder, open or closed. A compacted path such as `server/pkg` uses its last part. */
export function materialFolderIcon(path: string, open: boolean): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const icon = lookup(open ? folderNamesExpanded! : folderNames!, name);

  return svgName(icon ?? (open ? manifest.folderExpanded : manifest.folder));
}
