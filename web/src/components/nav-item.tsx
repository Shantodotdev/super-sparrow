import { Link, type LinkProps } from "@tanstack/react-router";
import { Icon, type IconName } from "./icon";

type NavItemProps = {
  to: LinkProps["to"];
  params?: LinkProps["params"];
  icon: IconName;
  iconClassName?: string;
  label: string;
  active?: boolean;
  badge?: number;
};

/** A sidebar link; `active` marks the section the current route belongs to. */
export function NavItem({
  to,
  params,
  icon,
  iconClassName = "",
  label,
  active = false,
  badge,
}: NavItemProps) {
  return (
    // An empty activeProps turns off the Link's own "active" class; the section decides instead.
    <Link
      to={to}
      params={params}
      activeProps={{}}
      title={label}
      className={`relative flex h-[34px] w-full items-center gap-[15px] rounded-lg border-0 px-[16px] text-left text-[#aab6c8] transition-[background-color,color] duration-160 hover:bg-[#12151a] hover:text-[#e2e7ef] rail:justify-center rail:gap-0 rail:px-0 rail:text-[0px] ${active ? "bg-[#1a1e25] text-[#f1f4fa] hover:bg-[#1a1e25] hover:text-[#f1f4fa]" : "bg-transparent"}`}
    >
      <Icon
        name={icon}
        className={`w-[17px] text-center text-[19px] leading-none rail:text-[20px] ${iconClassName}`}
      />
      <span className="min-w-0 flex-1 truncate rail:hidden">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-[#222834] px-[6px] py-px text-[11px] font-medium text-[#b6c4da] tabular-nums rail:hidden">
          {badge}
        </span>
      )}
    </Link>
  );
}
