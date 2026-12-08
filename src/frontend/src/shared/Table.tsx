import { type CSSProperties, type ReactNode, useState } from "react";
import { Icon } from "./Icon";

type SortDirection = "asc" | "desc";

type Column<T> = {
  key: string;
  header: string;
  sortable?: boolean;
  render: (row: T) => ReactNode;
  width?: string;
};

type Props<T> = {
  columns: Column<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  emptyMessage?: string;
  caption?: string;
  style?: CSSProperties;
};

export function Table<T>({
  columns,
  rows,
  getRowKey,
  onRowClick,
  emptyMessage = "No data",
  caption,
  style,
}: Props<T>) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>("asc");

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  return (
    <div className="nd-table-wrap" style={style}>
      <table className="nd-table" role="grid">
        {caption != null && <caption>{caption}</caption>}
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                aria-sort={
                  col.sortable
                    ? sortKey === col.key
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                    : undefined
                }
                onClick={col.sortable ? () => handleSort(col.key) : undefined}
                style={col.width != null ? { width: col.width } : undefined}
                tabIndex={col.sortable ? 0 : undefined}
                onKeyDown={
                  col.sortable
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSort(col.key);
                        }
                      }
                    : undefined
                }
              >
                {col.sortable ? (
                  <span className="nd-table__sort">
                    {col.header}
                    <Icon
                      name={
                        sortKey !== col.key
                          ? "sort"
                          : sortDir === "desc"
                            ? "arrow-down"
                            : "arrow-up"
                      }
                      size={12}
                    />
                  </span>
                ) : (
                  col.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="nd-table__empty">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={getRowKey(row)}
                onClick={onRowClick != null ? () => onRowClick(row) : undefined}
                role={onRowClick != null ? "button" : undefined}
                tabIndex={onRowClick != null ? 0 : undefined}
                onKeyDown={
                  onRowClick != null
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
              >
                {columns.map((col) => (
                  <td key={col.key}>{col.render(row)}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
