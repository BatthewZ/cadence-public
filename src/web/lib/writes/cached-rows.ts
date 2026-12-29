import {
  hashKey,
  type InferDataFromTag,
  type QueryClient,
  type QueryKey,
  replaceEqualDeep,
} from "@tanstack/react-query";

import type { Applied } from "./define-write";

type Row = { id: string };
type Values = Record<string, unknown>;

export type EditRows = (rows: readonly Row[], place: string) => readonly Row[];

export interface RowCopy {
  edit: (qc: QueryClient, change: EditRows) => void;
  takesNewRows?: boolean;
}

export interface CachedRows<R extends Row> {
  readonly copies: readonly RowCopy[];
  readonly shape?: R;
}

export interface RowChange<R extends Row> extends Applied {
  confirm: (server: Partial<R>) => void;
}

type FieldOf<Key extends QueryKey> = keyof InferDataFromTag<Values, Key> & string;

interface Claim {
  before: Map<string, Row>;
  next: Map<string, Claim>;
}

const lastClaims = new WeakMap<QueryClient, Map<string, Claim>>();

function claimFields(qc: QueryClient, rowId: string, fields: readonly string[]): Claim {
  const last = lastClaims.get(qc) ?? new Map<string, Claim>();
  lastClaims.set(qc, last);
  const claim: Claim = { before: new Map(), next: new Map() };
  for (const field of fields) {
    const key = `${rowId}:${field}`;
    last.get(key)?.next.set(field, claim);
    last.set(key, claim);
  }
  return claim;
}

export const sameValue = (a: unknown, b: unknown) =>
  a === b || (a !== undefined && b !== undefined && hashKey([a]) === hashKey([b]));

export function editCached<
  Untagged = unknown,
  Key extends QueryKey = QueryKey,
  Data = InferDataFromTag<Untagged, Key>,
>(qc: QueryClient, queryKey: Key, edit: (data: NoInfer<Data>) => NoInfer<Data>): void {
  const query = qc.getQueryCache().find<Data>({ queryKey, exact: true });
  const data = query?.state.data;
  if (!query || data === undefined) return;
  const edited = replaceEqualDeep(data, edit(data));
  if (edited === data) return;
  const { dataUpdatedAt, isInvalidated } = query.state;
  qc.setQueryData<unknown>(queryKey as QueryKey, edited, { updatedAt: dataUpdatedAt });
  if (isInvalidated) query.invalidate();
}

export function rowsIn<R extends Row>(...copies: RowCopy[]): CachedRows<R> {
  return { copies };
}

function editList(qc: QueryClient, key: QueryKey, field: string, change: EditRows): void {
  editCached<Record<string, readonly Row[] | undefined>>(qc, key, (data) => {
    const rows = data[field];
    if (!rows) return data;
    const edited = change(rows, hashKey(key));
    return edited === rows ? data : { ...data, [field]: edited };
  });
}

export function listIn<Key extends QueryKey>(queryKey: Key, field: FieldOf<Key>): RowCopy {
  return {
    takesNewRows: true,
    edit: (qc, change) => editList(qc, queryKey, field, change),
  };
}

export function listsUnder(prefix: QueryKey, field: string): RowCopy {
  return {
    edit: (qc, change) => {
      for (const { queryKey } of qc.getQueryCache().findAll({ queryKey: prefix })) {
        editList(qc, queryKey, field, change);
      }
    },
  };
}

export function detailIn<Key extends QueryKey>(queryKey: Key, field: FieldOf<Key>): RowCopy {
  return {
    edit: (qc, change) =>
      editCached<Record<string, Row | undefined>>(qc, queryKey, (data) => {
        const row = data[field];
        if (!row) return data;
        const edited = change([row], hashKey(queryKey)).at(0);
        return !edited || edited === row ? data : { ...data, [field]: edited };
      }),
  };
}

function editEverywhere(qc: QueryClient, rows: CachedRows<Row>, change: EditRows): void {
  for (const copy of rows.copies) copy.edit(qc, change);
}

function editRow(
  qc: QueryClient,
  rows: CachedRows<Row>,
  id: string,
  edit: (row: Row, place: string) => Row
): void {
  editEverywhere(qc, rows, (all, place) => {
    const index = all.findIndex((row) => row.id === id);
    if (index === -1) return all;
    const edited = edit(all[index], place);
    return edited === all[index] ? all : all.map((row, i) => (i === index ? edited : row));
  });
}

function takeFields(row: Row, source: object, fields: readonly string[]): Row {
  const values = source as Values;
  const differing = fields.filter((field) => !sameValue((row as Values)[field], values[field]));
  if (differing.length === 0) return row;
  const taken = Object.fromEntries(differing.map((field) => [field, values[field]]));
  const present = Object.entries({ ...row, ...taken }).filter(
    ([field]) => field in values || !differing.includes(field)
  );
  return Object.fromEntries(present) as Row;
}

function correctLaterUndos(
  claim: Claim,
  shown: object,
  settledAt: (place: string, field: string) => object | undefined
): void {
  for (const [field, { before }] of claim.next) {
    for (const [place, row] of before) {
      const settled = settledAt(place, field);
      const stillShown = sameValue((row as Values)[field], (shown as Values)[field]);
      if (settled && stillShown) before.set(place, takeFields(row, settled, [field]));
    }
  }
}

function confirmFields(
  qc: QueryClient,
  rows: CachedRows<Row>,
  id: string,
  { claim, shown, server }: { claim: Claim; shown: object; server: object }
): void {
  const isMine = (field: string) => field in shown && !claim.next.has(field);
  const accepted = Object.keys(server).filter((field) => field === "updatedAt" || isMine(field));
  correctLaterUndos(claim, shown, (_place, field) => (field in server ? server : undefined));
  editRow(qc, rows, id, (row) => takeFields(row, server, accepted));
}

export function changeRow<R extends Row>(
  qc: QueryClient,
  rows: CachedRows<R>,
  id: string,
  fields: Partial<NoInfer<R>>
): RowChange<R> {
  const names = Object.keys(fields);
  const claim = claimFields(qc, id, names);
  const { before, next } = claim;
  editRow(qc, rows, id, (row, place) => {
    before.set(place, row);
    return takeFields(row, fields, names);
  });
  return {
    undo: () => {
      correctLaterUndos(claim, fields, (place) => before.get(place));
      editRow(qc, rows, id, (row, place) => {
        const original = before.get(place);
        if (!original) return row;
        const stillMine = names.filter(
          (name) => !next.has(name) && sameValue((row as Values)[name], (fields as Values)[name])
        );
        return takeFields(row, original, stillMine);
      });
    },
    confirm: (server) => confirmFields(qc, rows, id, { claim, shown: fields, server }),
  };
}

export function addRow<R extends Row>(qc: QueryClient, rows: CachedRows<R>, row: R): RowChange<R> {
  const claim = claimFields(qc, row.id, Object.keys(row));
  for (const copy of rows.copies) {
    if (!copy.takesNewRows) continue;
    copy.edit(qc, (all) => (all.some(({ id }) => id === row.id) ? all : [...all, row]));
  }
  return {
    undo: () => void removeRow(qc, rows, row.id),
    confirm: (server) => confirmFields(qc, rows, row.id, { claim, shown: row, server }),
  };
}

export function removeRow<R extends Row>(
  qc: QueryClient,
  rows: CachedRows<R>,
  id: string
): Applied {
  const removed = new Map<string, { row: Row; index: number; following: Set<string> }>();
  editEverywhere(qc, rows, (all, place) => {
    const index = all.findIndex((row) => row.id === id);
    if (index === -1) return all;
    const following = new Set(all.slice(index + 1).map((row) => row.id));
    removed.set(place, { row: all[index], index, following });
    return all.filter((_, i) => i !== index);
  });
  return {
    undo: () =>
      editEverywhere(qc, rows, (all, place) => {
        const original = removed.get(place);
        if (!original || all.some((row) => row.id === id)) return all;
        const next = all.findIndex((row) => original.following.has(row.id));
        const target = next === -1 ? original.index : next;
        return [...all.slice(0, target), original.row, ...all.slice(target)];
      }),
  };
}
