/**
 * The viewed check: a filled circle once viewed, an outline before, in the current text color.
 * It is one SVG drawn at its own size, since a CSS border with a scaled icon renders blurry.
 */
export function ViewedMark({ checked }: { checked: boolean }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
      {checked ? (
        <circle cx="8" cy="8" r="7" fill="currentColor" />
      ) : (
        <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
      )}
      <path
        d="M5 8.25 7 10.25 11 6"
        stroke={checked ? "#fff" : "currentColor"}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
