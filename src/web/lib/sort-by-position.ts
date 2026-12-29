export function sortByPosition<T extends { position: string; id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.position < b.position) return -1;
    if (a.position > b.position) return 1;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}
