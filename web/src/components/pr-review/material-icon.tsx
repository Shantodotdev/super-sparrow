import { materialFileIcon, materialFolderIcon } from "../../lib/material-icons";

// Every icon is emitted as its own file, so the browser fetches only the ones on screen.
const urls = import.meta.glob<string>(
  ["/node_modules/material-icon-theme/icons/*.svg", "!**/*_light.svg", "!**/*_highContrast.svg"],
  { eager: true, import: "default", query: "?url&no-inline" },
);
const urlByName = new Map(
  Object.entries(urls).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]),
);

/** The colored Material icon for a file, or for a folder when `folder` says whether it is open. */
export function MaterialIcon({
  path,
  folder,
  className = "size-[18px] shrink-0",
}: {
  path: string;
  folder?: "open" | "closed";
  className?: string;
}) {
  const name = folder ? materialFolderIcon(path, folder === "open") : materialFileIcon(path);

  return <img src={urlByName.get(name)} alt="" aria-hidden="true" className={className} />;
}
