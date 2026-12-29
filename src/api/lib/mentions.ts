import { eq } from "drizzle-orm";

import type { Database } from "../../db";
import { user as userTable } from "../../db/schema/auth";
import { projectMember } from "../../db/schema/project";

export async function parseMentions(
  db: Database,
  text: string,
  projectId: string
): Promise<string[]> {
  const members = await db
    .select({ userId: projectMember.userId, name: userTable.name })
    .from(projectMember)
    .innerJoin(userTable, eq(projectMember.userId, userTable.id))
    .where(eq(projectMember.projectId, projectId));

  if (members.length === 0) return [];

  const resolvedIds: string[] = [];

  const quotedPattern = /@"([^"]+)"/g;
  let match;
  while ((match = quotedPattern.exec(text)) !== null) {
    const lower = match[1].toLowerCase();
    const found = members.find((m) => m.name.toLowerCase() === lower);
    if (found) resolvedIds.push(found.userId);
  }

  const unquotedPattern = /@(\w+)/g;
  while ((match = unquotedPattern.exec(text)) !== null) {
    const beforeAt = text.lastIndexOf('@"', match.index);
    if (beforeAt !== -1 && beforeAt === match.index - 1) continue;

    const startPos = match.index + 1;
    const remaining = text.substring(startPos);

    const found = members
      .filter((m) => remaining.toLowerCase().startsWith(m.name.toLowerCase()))
      .sort((a, b) => b.name.length - a.name.length)[0];

    if (found) {
      resolvedIds.push(found.userId);
    } else {
      const word = match[1].toLowerCase();
      const partial = members.find((m) =>
        m.name
          .toLowerCase()
          .split(/\s+/)
          .some((w) => w === word)
      );
      if (partial) resolvedIds.push(partial.userId);
    }
  }

  return [...new Set(resolvedIds)];
}
