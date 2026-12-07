import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  decodeText,
  delimiterFor,
  encodeText,
  parseDelimited,
  serializeDelimited,
  type DelimitedTable,
} from "../../lib/file-formats";
import { buttonClass, iconButtonClass, ViewerMessage, type BodyProps } from "./viewer-ui";

/** The most rows shown when reading a table. */
const maxViewRows = 5000;

/** The most rows the grid editor takes on; beyond it the file is better edited elsewhere. */
const maxEditRows = 2000;

const cellClass = "border border-[#222730] px-2 py-1 text-left align-top font-normal";

/** The widest row of a table, so ragged rows still line up. */
function columnCount(rows: string[][]): number {
  return rows.reduce((widest, row) => Math.max(widest, row.length), 0);
}

/** A CSV or TSV file: a table to read, and a grid of inputs to edit. */
export function TableBody({
  content,
  editing,
  onDraft,
  format,
}: BodyProps & { format: "csv" | "tsv" }) {
  const delimiter = delimiterFor(format);
  const original = useMemo(() => decodeText(content), [content]);
  const parsed = useMemo(
    () => parseDelimited(original.text, delimiter),
    [original.text, delimiter],
  );
  const [rows, setRows] = useState<string[][]>(parsed.rows);

  const columns = columnCount(rows);

  /** Stores new rows and reports whether they differ from the stored file. */
  const commit = (next: string[][]) => {
    setRows(next);

    const table: DelimitedTable = { ...parsed, rows: next };
    const text = serializeDelimited(table, delimiter);
    onDraft(text === original.text ? null : { serialize: () => encodeText(text, original.bom) });
  };

  const setCell = (rowIndex: number, columnIndex: number, value: string) =>
    commit(
      rows.map((row, index) => {
        if (index !== rowIndex) return row;
        const next = [...row];
        while (next.length <= columnIndex) next.push("");
        next[columnIndex] = value;
        return next;
      }),
    );

  const addRow = () => commit([...rows, Array.from({ length: Math.max(columns, 1) }, () => "")]);

  const deleteRow = (rowIndex: number) => commit(rows.filter((_, index) => index !== rowIndex));

  const addColumn = () =>
    commit(
      (rows.length === 0 ? [[]] : rows).map((row) => [
        ...row,
        ...Array.from({ length: columns - row.length }, () => ""),
        "",
      ]),
    );

  const deleteColumn = (columnIndex: number) =>
    commit(rows.map((row) => row.filter((_, index) => index !== columnIndex)));

  if (rows.length === 0 && !editing) {
    return <ViewerMessage>This file is empty.</ViewerMessage>;
  }

  if (!editing) {
    const shown = rows.slice(0, maxViewRows);
    const [header, ...body] = shown;

    return (
      <div className="min-h-full text-[13px] text-[#d7dfeb]">
        <table className="border-separate border-spacing-0">
          <thead className="sticky top-0 z-10 bg-[#12151a]">
            <tr>
              <th className={`${cellClass} sticky left-0 bg-[#12151a] text-[#5f6c80]`}>1</th>
              {Array.from({ length: columns }, (_, index) => (
                <th key={index} className={`${cellClass} font-semibold whitespace-nowrap`}>
                  {header?.[index] ?? ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, rowIndex) => (
              <tr key={rowIndex} className="hover:bg-[#12151a]">
                <th className={`${cellClass} sticky left-0 bg-[#0d0f12] text-[#5f6c80]`}>
                  {rowIndex + 2}
                </th>
                {Array.from({ length: columns }, (_, index) => (
                  <td key={index} className={`${cellClass} max-w-120 wrap-break-word`}>
                    {row[index] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > maxViewRows && (
          <p className="p-3 text-[#9ba9bc]">
            Showing the first {maxViewRows} of {rows.length} rows. Download the file to see all.
          </p>
        )}
      </div>
    );
  }

  if (rows.length > maxEditRows) {
    return (
      <ViewerMessage>
        This table has {rows.length} rows, too many to edit here. Download it to edit.
      </ViewerMessage>
    );
  }

  return (
    <div className="min-h-full text-[13px]">
      <div className="flex gap-2 border-b border-[#222730] p-2">
        <button type="button" className={buttonClass} onClick={addRow}>
          <Plus size={14} aria-hidden="true" />
          Add row
        </button>
        <button type="button" className={buttonClass} onClick={addColumn}>
          <Plus size={14} aria-hidden="true" />
          Add column
        </button>
      </div>
      <table className="border-separate border-spacing-0">
        <thead className="sticky top-0 z-10 bg-[#12151a]">
          <tr>
            <th className={`${cellClass} sticky left-0 bg-[#12151a]`} />
            {Array.from({ length: columns }, (_, index) => (
              <th key={index} className={`${cellClass} bg-[#12151a] text-center`}>
                <button
                  type="button"
                  className={iconButtonClass}
                  aria-label={`Delete column ${index + 1}`}
                  title={`Delete column ${index + 1}`}
                  onClick={() => deleteColumn(index)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              <th className={`${cellClass} sticky left-0 bg-[#0d0f12] whitespace-nowrap`}>
                <span className="mr-1 text-[#5f6c80]">{rowIndex + 1}</span>
                <button
                  type="button"
                  className={iconButtonClass}
                  aria-label={`Delete row ${rowIndex + 1}`}
                  title={`Delete row ${rowIndex + 1}`}
                  onClick={() => deleteRow(rowIndex)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </th>
              {Array.from({ length: columns }, (_, columnIndex) => (
                <td key={columnIndex} className="border border-[#222730] p-0">
                  {/* A textarea, unlike an input, keeps the line breaks a quoted cell may hold. */}
                  <textarea
                    aria-label={`Row ${rowIndex + 1}, column ${columnIndex + 1}`}
                    value={row[columnIndex] ?? ""}
                    rows={(row[columnIndex] ?? "").split("\n").length}
                    onChange={(event) => setCell(rowIndex, columnIndex, event.target.value)}
                    className="block w-full min-w-32 resize-none border-0 bg-transparent px-2 py-1.5 align-top text-[#d7dfeb] outline-none focus:bg-[#171b22]"
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
