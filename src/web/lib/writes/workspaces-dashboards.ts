import type { QueryKey } from "@tanstack/react-query";

import type { RowCopy } from "./cached-rows";
import { listsOnDashboards } from "./task-lists";

const SHOWN = { projectName: "projectId", taskGroupName: "taskGroupId" } as const;

type NamedRow = { id: string } & Partial<
  Record<keyof typeof SHOWN | "projectId" | "taskGroupId", string>
>;

export function nameOnDashboards(
  dashboard: QueryKey,
  nameField: keyof typeof SHOWN,
  id: string
): RowCopy {
  return {
    edit: (qc, change) =>
      listsOnDashboards(dashboard).edit(qc, (rows, place) =>
        rows.map((row: NamedRow) => {
          const name = row[nameField];
          if (row[SHOWN[nameField]] !== id || name === undefined) return row;
          const shown = { id, name };
          const [next] = change([shown], `${place}:${row.id}`) as (typeof shown)[];
          return !next || next.name === name ? row : { ...row, [nameField]: next.name };
        })
      ),
  };
}
