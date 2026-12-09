/** The name to show for a GitHub account: its display name, or its login when it has none. */
export function authorName(name: string, login: string): string {
  return name || login;
}

/** A GitHub account's picture, or its initial when GitHub sent none. */
export function GitHubAvatar({
  name,
  url,
  className = "size-7",
}: {
  name: string;
  url: string;
  className?: string;
}) {
  if (url.startsWith("https://")) {
    return (
      <img
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        className={`shrink-0 rounded-full bg-[#1f2530] ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full bg-[#1f2530] text-[12px] font-semibold text-[#d7dfeb] uppercase ${className}`}
    >
      {name.slice(0, 1)}
    </span>
  );
}
