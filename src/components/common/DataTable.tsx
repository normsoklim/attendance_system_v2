// src/components/common/DataTable.tsx
// Canonical list-table UI for the whole system.
//
// Every screen that lists data in a table (staff, users, departments,
// permissions, dashboard attendance, attendance history, reports) renders
// through this component so the table chrome — wrapper border/radius,
// header row, cell padding, row dividers and hover — is identical
// everywhere. The visual rules live in the "Canonical list table" block
// at the end of globals.css (.list-table-wrap / .data-table.list-table);
// page-specific classes are only passed through for responsive
// show/hide behaviour (e.g. "report-desktop-table") and column sizing.
//
// Usage: pass the header row(s) via the `header` prop and the body rows
// as children. `wrapClassName` / `className` keep the page-specific
// responsive and sizing classes the table already had.

import type { CSSProperties, ReactNode } from "react";

type DataTableProps = {
  /** Header row(s) rendered inside the table head element. */
  header: ReactNode;
  /** Body rows rendered inside the table body element. */
  children: ReactNode;
  /** Extra classes for the outer scroll wrapper (responsive show/hide). */
  wrapClassName?: string;
  /** Extra classes for the table element (page-specific sizing). */
  className?: string;
  /** Minimum table width, e.g. "1200px" for very wide tables. */
  minWidth?: CSSProperties["minWidth"];
  /** Optional key for the body element (used to re-animate paged rows). */
  bodyKey?: string;
  /** Optional class for the body element (e.g. page fade animation). */
  bodyClassName?: string;
  "aria-label"?: string;
};

export function DataTable({
  header,
  children,
  wrapClassName,
  className,
  minWidth,
  bodyKey,
  bodyClassName,
  "aria-label": ariaLabel,
}: DataTableProps) {
  // NOTE: never put explicit whitespace text nodes (e.g. {" "}) inside
  // <table>/<thead>/<tbody>/<tr> — browsers foster-parent them out of the
  // table, which breaks hydration. JSX whitespace containing newlines is
  // stripped by the compiler, so plain formatting here is safe.
  return (
    <div
      className={
        "table-wrap list-table-wrap" +
        (wrapClassName ? " " + wrapClassName : "")
      }
    >
      <table
        className={"data-table list-table" + (className ? " " + className : "")}
        style={minWidth ? { minWidth } : undefined}
        aria-label={ariaLabel}
      >
        <thead>{header}</thead>
        <tbody key={bodyKey} className={bodyClassName}>
          {children}
        </tbody>
      </table>
    </div>
  );
}
/** Shared empty-state row: one muted, centered cell spanning all columns. */ export function DataTableEmpty({
  colSpan,
  children,
}: {
  colSpan: number;
  children: ReactNode;
}) {
  return (
    <tr className="data-table__empty-row">
      <td colSpan={colSpan} className="data-table__empty">
        {children}
      </td>
    </tr>
  );
}
