import { format, parseISO } from "date-fns";
import type { DayCount } from "../../lib/home-stats";

const plotHeight = 160;

const series = [
  { key: "issues", label: "Team issues", color: "#3987e5" },
  { key: "tasks", label: "Personal tasks", color: "#199e70" },
] as const;

/** Stacked bars of the work finished each day, with the same numbers as a table for screen readers. */
export function CompletionChart({ days }: { days: DayCount[] }) {
  const highest = Math.max(...days.map((day) => day.issues + day.tasks));
  const top = Math.max(4, Math.ceil(highest / 2) * 2);

  return (
    <div className="relative">
      <div className="mb-4 flex flex-wrap items-center gap-4 text-[15px] text-[#a2aec2]">
        {series.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-2">
            <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: item.color }} />
            {item.label}
          </span>
        ))}
      </div>

      <div aria-hidden="true" className="flex gap-2">
        <div
          style={{ height: plotHeight }}
          className="flex w-7 shrink-0 flex-col justify-between text-right text-[14px] leading-none text-[#8a99af] tabular-nums"
        >
          <span className="-translate-y-1/2">{top}</span>
          <span>{top / 2}</span>
          <span className="translate-y-1/2">0</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height: plotHeight }}>
            <div className="absolute inset-x-0 top-0 border-t border-[#1b202a]" />
            <div className="absolute inset-x-0 top-1/2 border-t border-[#1b202a]" />
            <div className="absolute inset-x-0 bottom-0 border-t border-[#303747]" />

            <div className="relative flex h-full">
              {days.map((day) => (
                <div
                  key={day.date}
                  className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end rounded-md hover:bg-[#ffffff08]"
                >
                  <div className="flex w-full max-w-[24px] flex-col gap-[2px] overflow-hidden rounded-t-[4px] px-[2px]">
                    {[...series].reverse().map((item) =>
                      day[item.key] ? (
                        <div
                          key={item.key}
                          className="rounded-[1px] first:rounded-t-[4px]"
                          style={{
                            height: (day[item.key] / top) * plotHeight - 1,
                            backgroundColor: item.color,
                          }}
                        />
                      ) : null,
                    )}
                  </div>

                  <div className="pointer-events-none absolute bottom-full z-1 mb-1 hidden rounded-lg border border-[#2b3342] bg-[#141821] px-3 py-2 text-[14px] whitespace-nowrap shadow-[0_8px_24px_#000a] group-hover:block">
                    <div className="font-medium text-[#edf0f6]">
                      {format(parseISO(day.date), "EEE, MMM d")}
                    </div>
                    {series.map((item) => (
                      <div key={item.key} className="mt-0.5 text-[#a2aec2] tabular-nums">
                        {item.label}: {day[item.key]}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-2 flex text-[14px] text-[#8a99af] tabular-nums">
            {days.map((day) => (
              <span key={day.date} className="min-w-0 flex-1 text-center">
                {format(parseISO(day.date), "d")}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="sr-only">
        <table>
          <caption>Completed per day</caption>
          <thead>
            <tr>
              <th>Day</th>
              {series.map((item) => (
                <th key={item.key}>{item.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date}>
                <td>{format(parseISO(day.date), "MMMM d")}</td>
                <td>{day.issues}</td>
                <td>{day.tasks}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
