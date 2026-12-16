import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

type ModalProps = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  overlayClassName?: string;
  label?: string;
  labelledBy?: string;
  variant?: "dialog" | "drawer";
};

const dialogExitDuration = 210;
const drawerExitDuration = 260;

/** Presents an animated dialog or side drawer and restores focus when it closes. */
export function Modal({
  open,
  onClose,
  children,
  className = "",
  overlayClassName = "",
  label,
  labelledBy,
  variant = "dialog",
}: ModalProps) {
  const [present, setPresent] = useState(open);
  const dialog = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (open) {
      if (!present) previousFocus.current = document.activeElement as HTMLElement | null;
      setPresent(true);
      return;
    }
    if (!present) return;
    // The desktop webview keeps keys going to a focused input after its dialog is removed, even
    // when the input was disabled during a save and the page reports nothing focused. That blocks
    // page shortcuts, so take focus onto the surface and release it before the dialog leaves.
    const active = document.activeElement;
    if (!active || active === document.body || dialog.current?.contains(active)) {
      dialog.current?.focus({ preventScroll: true });
      dialog.current?.blur();
    }
    const exitDuration = variant === "drawer" ? drawerExitDuration : dialogExitDuration;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(
      () => {
        setPresent(false);
        if (previousFocus.current?.isConnected) previousFocus.current.focus();
        previousFocus.current = null;
      },
      reducedMotion ? 0 : exitDuration,
    );
    return () => window.clearTimeout(timer);
  }, [open, present, variant]);

  useEffect(() => {
    if (!open || !present) return;
    if (dialog.current?.contains(document.activeElement)) return;
    const target = dialog.current?.querySelector<HTMLElement>("[autofocus]") ?? dialog.current;
    target?.focus();
  }, [open, present]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    if (event.key !== "Tab") return;
    const controls = Array.from(
      dialog.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((element) => element.getClientRects().length > 0);
    if (!controls.length) {
      event.preventDefault();
      dialog.current?.focus();
      return;
    }
    const first = controls[0]!;
    const last = controls[controls.length - 1]!;
    if (
      event.shiftKey &&
      (document.activeElement === first || document.activeElement === dialog.current)
    ) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!present) return null;
  return (
    <div
      className={`${
        variant === "drawer"
          ? "fixed inset-0 z-10 flex justify-end bg-[#0006] [&.is-entering]:animate-[drawer-backdrop-in_280ms_ease-out_both] motion-reduce:[&.is-entering]:animate-none [&.is-exiting]:pointer-events-none [&.is-exiting]:animate-[drawer-backdrop-out_250ms_ease-in_forwards] motion-reduce:[&.is-exiting]:animate-none"
          : "fixed inset-0 z-10 flex items-start justify-center bg-[#0009] px-[20px] pt-[12vh] pb-[20px] [transition:background-color_180ms_cubic-bezier(0.4,0,0.6,1)] motion-reduce:[transition:none] motion-reduce:[&_.modal-surface]:[transition:none] starting:[&.is-entering]:bg-transparent starting:[&.is-entering_.modal-surface]:transform-[scale(0.9)] starting:[&.is-entering_.modal-surface]:opacity-0 [&.is-exiting]:pointer-events-none [&.is-exiting]:bg-transparent [&.is-exiting_.modal-surface]:transform-[scale(0.9)] [&.is-exiting_.modal-surface]:opacity-0"
      } ${open ? "is-entering" : "is-exiting"} ${overlayClassName}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && open) onClose();
      }}
    >
      <div
        ref={dialog}
        className={`modal-surface ${
          variant === "drawer"
            ? "outline-none in-[.is-entering]:animate-[drawer-slide-in_300ms_cubic-bezier(0.22,1,0.36,1)_both] in-[.is-exiting]:animate-[drawer-slide-out_250ms_cubic-bezier(0.4,0,1,1)_forwards] motion-reduce:in-[.is-entering]:animate-none motion-reduce:in-[.is-exiting]:animate-none"
            : "transform-[scale(1)] opacity-100 outline-none [transition:opacity_210ms_cubic-bezier(0.4,0,0.6,1),transform_210ms_cubic-bezier(0.4,0,0.6,1)]"
        } ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
