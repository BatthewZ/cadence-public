export type CompleteRow<T extends { $inferInsert: object }> = Required<T["$inferInsert"]>;
