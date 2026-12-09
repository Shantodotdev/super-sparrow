import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

/**
 * A button's label, replaced by a spinner while its action runs. The label keeps its space, so
 * the button does not change size.
 */
export function ButtonContent({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <span className="relative inline-flex items-center justify-center" aria-busy={pending}>
      <span className={`inline-flex items-center gap-1.5 ${pending ? "invisible" : ""}`}>
        {children}
      </span>
      {pending && (
        <span
          role="status"
          aria-label="Working"
          className="absolute inset-0 grid place-items-center"
        >
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        </span>
      )}
    </span>
  );
}
