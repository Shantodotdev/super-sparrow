import { Check } from "lucide-react";

/** A checkbox's box: filled blue with a white check when checked, an outline when not. */
export function CheckboxMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-[18px] shrink-0 place-items-center rounded-[5px] border ${
        checked
          ? "border-[#426fff] bg-[#426fff] text-white"
          : "border-[#4a5260] bg-transparent text-transparent"
      }`}
    >
      <Check className="size-3" strokeWidth={3.5} />
    </span>
  );
}
