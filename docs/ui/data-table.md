# DataTable

High-level data table built on [Table](table.md). Accepts a typed data array and column definitions, then handles sorting, row selection, pagination, loading skeletons, and empty states automatically.

**Source:** `src/web/components/ui/DataTable.tsx`
**Dependencies:** `Table`, `Checkbox`, `EmptyState`, `Pagination`, `Skeleton`

## Sorting

### Uncontrolled (client-side)

When `sort` prop is omitted, DataTable manages sort state internally and sorts `data` in memory.

- Click a sortable column: ascending → descending → unsorted (cycle).
- Sorts by `row[key]`, or by the column's `sortValue` when the cell shows something else, such as a name for an id. Empty values come last in both directions.

### Controlled (server-side)

When `sort` is provided, DataTable does not reorder `data`. The parent is responsible for fetching sorted data and passing it in. `onSortChange` fires with the new sort state (or `null` to clear).

## Selection

When `selectable` is `true`:

- A checkbox column is prepended to the table.
- Header checkbox toggles select-all / deselect-all for visible rows.
- The header checkbox shows an indeterminate state when some (but not all) rows are selected.
- Selected rows receive accent-tinted background via `Table.Row`'s `selected` prop.
- Selection state is fully controlled via `selectedKeys` and `onSelectionChange`.

## Loading State

When `loading` is `true`:

- Header row renders normally (with column headers).
- Body renders `loadingRowCount` skeleton rows using `Skeleton` components.
- Selection checkboxes appear as rectangular skeletons.
- Striping is disabled during loading.

## Empty State

When `data` is empty and `loading` is `false`:

- Header row renders normally.
- Body renders a single full-width cell containing `emptyContent` or a default `EmptyState` with "No data" title and description.

## Pagination

When `page`, `totalPages`, and `onPageChange` are all provided, a centered `Pagination` component renders below the table with `16px` top margin.

## Usage

### Basic

```tsx
import { DataTable, type ColumnDef } from "@/web/components/ui/DataTable";

type User = { id: number; name: string; email: string };

const columns: ColumnDef<User>[] = [
  { key: "name", header: "Name", sortable: true },
  { key: "email", header: "Email" },
];

<DataTable data={users} columns={columns} rowKey={(row) => row.id} />;
```

### With Selection and Pagination

```tsx
const [selected, setSelected] = useState<Set<string | number>>(new Set());
const [page, setPage] = useState(1);

<DataTable
  data={users}
  columns={columns}
  rowKey={(row) => row.id}
  selectable
  selectedKeys={selected}
  onSelectionChange={setSelected}
  page={page}
  totalPages={10}
  onPageChange={setPage}
/>;
```

### Server-Side Sorting

```tsx
const [sort, setSort] = useState<SortState | null>(null);

<DataTable
  data={serverData}
  columns={columns}
  rowKey={(row) => row.id}
  sort={sort ?? undefined}
  onSortChange={setSort}
/>;
```

### Loading State

```tsx
<DataTable data={[]} columns={columns} rowKey={(row) => row.id} loading loadingRowCount={8} />
```

### Custom Empty State

```tsx
<DataTable
  data={[]}
  columns={columns}
  rowKey={(row) => row.id}
  emptyContent={<p>No users found. Try adjusting your filters.</p>}
/>
```
