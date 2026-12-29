import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { type ColumnDef, DataTable } from "./DataTable";

type Item = { id: number; name: string; age: number };

const columns: ColumnDef<Item>[] = [
  { key: "name", header: "Name" },
  { key: "age", header: "Age" },
];

const data: Item[] = [
  { id: 1, name: "Alice", age: 30 },
  { id: 2, name: "Bob", age: 25 },
];

const rowKey = (row: Item) => row.id;

describe("DataTable", () => {
  it("renders column headers from column definitions", () => {
    render(<DataTable data={data} columns={columns} rowKey={rowKey} />);

    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.getByText("Age")).toBeInTheDocument();
  });

  it("renders row data", () => {
    render(<DataTable data={data} columns={columns} rowKey={rowKey} />);

    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("30")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("25")).toBeInTheDocument();
  });

  it("uses custom render function on column", () => {
    const customColumns: ColumnDef<Item>[] = [
      {
        key: "name",
        header: "Name",
        render: (row) => <strong>{row.name.toUpperCase()}</strong>,
      },
      { key: "age", header: "Age" },
    ];

    render(<DataTable data={data} columns={customColumns} rowKey={rowKey} />);

    expect(screen.getByText("ALICE")).toBeInTheDocument();
    expect(screen.getByText("BOB")).toBeInTheDocument();
  });

  it("clicking sortable header calls onSortChange", async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();

    const sortableColumns: ColumnDef<Item>[] = [
      { key: "name", header: "Name", sortable: true },
      { key: "age", header: "Age" },
    ];

    render(
      <DataTable
        data={data}
        columns={sortableColumns}
        rowKey={rowKey}
        onSortChange={onSortChange}
      />
    );

    await user.click(screen.getByText("Name"));
    expect(onSortChange).toHaveBeenCalledWith({ key: "name", direction: "asc" });
  });

  it("renders checkboxes when selectable=true", () => {
    render(
      <DataTable
        data={data}
        columns={columns}
        rowKey={rowKey}
        selectable
        selectedKeys={new Set()}
        onSelectionChange={vi.fn()}
      />
    );

    expect(screen.getByRole("checkbox", { name: /select all rows/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /select row 1/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /select row 2/i })).toBeInTheDocument();
  });

  it("select all checkbox selects all rows", async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();

    render(
      <DataTable
        data={data}
        columns={columns}
        rowKey={rowKey}
        selectable
        selectedKeys={new Set()}
        onSelectionChange={onSelectionChange}
      />
    );

    await user.click(screen.getByRole("checkbox", { name: /select all rows/i }));
    expect(onSelectionChange).toHaveBeenCalledWith(new Set([1, 2]));
  });

  it("individual row checkbox calls onSelectionChange", async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();

    render(
      <DataTable
        data={data}
        columns={columns}
        rowKey={rowKey}
        selectable
        selectedKeys={new Set()}
        onSelectionChange={onSelectionChange}
      />
    );

    await user.click(screen.getByRole("checkbox", { name: /select row 1/i }));
    expect(onSelectionChange).toHaveBeenCalledWith(new Set([1]));
  });

  it("renders Pagination when page and totalPages are provided", () => {
    render(
      <DataTable
        data={data}
        columns={columns}
        rowKey={rowKey}
        page={1}
        totalPages={5}
        onPageChange={vi.fn()}
      />
    );

    expect(screen.getByRole("navigation", { name: /pagination/i })).toBeInTheDocument();
  });

  it("shows skeleton rows when loading=true", () => {
    render(<DataTable data={[]} columns={columns} rowKey={rowKey} loading loadingRowCount={3} />);

    const skeletons = screen.getAllByRole("status", { name: /loading/i });
    expect(skeletons).toHaveLength(6);
  });

  it("shows 'No data' EmptyState when data is empty", () => {
    render(<DataTable data={[]} columns={columns} rowKey={rowKey} />);

    expect(screen.getByText(/no data/i)).toBeInTheDocument();
  });

  it("shows custom emptyContent when provided", () => {
    render(
      <DataTable
        data={[]}
        columns={columns}
        rowKey={rowKey}
        emptyContent={<div>Nothing to see here</div>}
      />
    );

    expect(screen.getByText("Nothing to see here")).toBeInTheDocument();
  });

  describe("sorting", () => {
    type Row = { id: string; owner: string | null; size: number | null };
    const rows: Row[] = [
      { id: "u1", owner: null, size: 10 },
      { id: "u2", owner: "bea", size: 9 },
      { id: "u3", owner: "", size: null },
      { id: "u4", owner: "Al", size: 100 },
    ];

    async function orders(column: Partial<ColumnDef<Row>> & { key: string }) {
      const user = userEvent.setup();
      render(
        <DataTable
          data={rows}
          columns={[
            { key: "id", header: "Id" },
            { header: "Sorted", sortable: true, render: () => null, ...column },
          ]}
          rowKey={(row) => row.id}
        />
      );
      const shown = () => screen.getAllByText(/^u\d$/).map((cell) => cell.textContent);
      await user.click(screen.getByText("Sorted"));
      const asc = shown();
      await user.click(screen.getByText("Sorted"));
      const desc = shown();
      await user.click(screen.getByText("Sorted"));
      return { asc, desc, off: shown() };
    }

    it("keeps empty text last in both directions", async () => {
      expect(await orders({ key: "owner" })).toEqual({
        asc: ["u4", "u2", "u1", "u3"],
        desc: ["u2", "u4", "u1", "u3"],
        off: ["u1", "u2", "u3", "u4"],
      });
    });

    it("sorts numbers by size, with empty ones last in both directions", async () => {
      expect(await orders({ key: "size" })).toMatchObject({
        asc: ["u2", "u1", "u4", "u3"],
        desc: ["u4", "u1", "u2", "u3"],
      });
    });

    it("sorts by the column's sortValue when it has one", async () => {
      const rank: Record<string, number | null> = { u1: 2, u2: null, u3: 0, u4: 1 };
      expect(await orders({ key: "size", sortValue: (row) => rank[row.id] })).toMatchObject({
        asc: ["u3", "u4", "u1", "u2"],
        desc: ["u1", "u4", "u3", "u2"],
      });
    });
  });
});
