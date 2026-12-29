import { z } from "zod";

import { generateNKeysBetween } from "../../../../shared/lib/fractional-index";
import { LABEL_COLORS } from "../../../../shared/schemas/label";
import type {
  ExportedComment,
  ExportedLabel,
  ExportedProject,
  ExportedSubtask,
  ExportedTask,
  ExportedTaskGroup,
} from "../../../../shared/schemas/workspace-export";
import type { ImportDocument } from "../../../../shared/schemas/workspace-import";

const trelloPos = z.number().optional().catch(undefined);

export const trelloLabelSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string().default(""),
  color: z.string().nullable().default(null),
});

export const trelloListSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string().default(""),
  closed: z.boolean().default(false),
  pos: trelloPos,
});

export const trelloCardSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string().default(""),
  desc: z.string().default(""),
  closed: z.boolean().default(false),
  idList: z.string().optional(),
  due: z.string().nullable().optional().catch(null),
  dueComplete: z.boolean().default(false).catch(false),
  idLabels: z.array(z.string()).default([]).catch([]),
  pos: trelloPos,
  dateLastActivity: z.string().nullable().optional().catch(null),
});

export const trelloCheckItemSchema = z.looseObject({
  id: z.string().optional(),
  name: z.string().default(""),
  state: z.string().default("incomplete"),
  pos: trelloPos,
});

export const trelloChecklistSchema = z.looseObject({
  id: z.string().optional(),
  idCard: z.string().optional(),
  name: z.string().default(""),
  pos: trelloPos,
  checkItems: z.array(trelloCheckItemSchema).default([]),
});

export const trelloActionSchema = z.looseObject({
  id: z.string().optional(),
  type: z.string().default(""),
  date: z.string().optional(),
  data: z
    .looseObject({
      text: z.string().optional(),
      card: z.looseObject({ id: z.string().optional() }).optional(),
    })
    .optional(),
  memberCreator: z
    .looseObject({
      fullName: z.string().optional(),
      username: z.string().optional(),
    })
    .nullable()
    .optional(),
});

export const trelloMemberSchema = z.looseObject({
  id: z.string().optional(),
  fullName: z.string().optional(),
  username: z.string().optional(),
});

export const trelloBoardSchema = z.looseObject({
  id: z.string().min(1).optional(),
  name: z.string().default(""),
  desc: z.string().nullable().default(null),
  dateLastActivity: z.string().nullable().optional().catch(null),
  labels: z.array(trelloLabelSchema).default([]),
  lists: z.array(trelloListSchema).default([]),
  cards: z.array(trelloCardSchema).default([]),
  checklists: z.array(trelloChecklistSchema).default([]),
  actions: z.array(trelloActionSchema).default([]),
  members: z.array(trelloMemberSchema).default([]),
});

export type TrelloBoard = z.infer<typeof trelloBoardSchema>;

const TRELLO_COLOR_TO_LABEL_COLOR: Record<string, (typeof LABEL_COLORS)[number]> = {
  green: "#22c55e",
  yellow: "#eab308",
  orange: "#f97316",
  red: "#ef4444",
  purple: "#8b5cf6",
  blue: "#3b82f6",
  sky: "#06b6d4",
  lime: "#22c55e",
  pink: "#ec4899",
  black: "#6b7280",
};

const TRELLO_FALLBACK_LABEL_COLOR: (typeof LABEL_COLORS)[number] = "#6b7280";

export function trelloColorToLabelColor(
  color: string | null | undefined
): (typeof LABEL_COLORS)[number] {
  if (!color) return TRELLO_FALLBACK_LABEL_COLOR;
  const base = color.toLowerCase().replace(/_(dark|light)$/, "");
  return TRELLO_COLOR_TO_LABEL_COLOR[base] ?? TRELLO_FALLBACK_LABEL_COLOR;
}

function labelNameFromColor(color: string | null | undefined): string {
  if (!color) return "gray";
  return color.toLowerCase().replace(/_/g, " ");
}

export interface TrelloConversionResult {
  document: ImportDocument;
  closedItemsSkipped: number;
  warnings: string[];
}

export interface TrelloConvertOptions {
  now?: Date;
}

const PROJECT_NAME_MAX = 100;
const PROJECT_DESCRIPTION_MAX = 1000;
const GROUP_NAME_MAX = 100;
const TASK_TITLE_MAX = 200;
const TASK_DESCRIPTION_MAX = 5000;
const LABEL_NAME_MAX = 30;
const SUBTASK_TITLE_MAX = 200;
const COMMENT_BODY_MAX = 5000;

const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

function trelloIdToIsoDate(id: string | undefined, fallbackIso: string): string {
  if (!id || !OBJECT_ID_RE.test(id)) return fallbackIso;
  const seconds = Number.parseInt(id.slice(0, 8), 16);
  if (!Number.isFinite(seconds) || seconds <= 0) return fallbackIso;
  return new Date(seconds * 1000).toISOString();
}

function normalizeIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function truncate(value: string, max: number, onTruncate?: () => void): string {
  if (value.length <= max) return value;
  onTruncate?.();
  let cut = value.slice(0, max);
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

function byPos<T extends { pos?: number | undefined }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const posA = a.item.pos ?? Number.POSITIVE_INFINITY;
      const posB = b.item.pos ?? Number.POSITIVE_INFINITY;
      if (posA !== posB) return posA - posB;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

function plural(count: number, singular: string): string {
  return count === 1 ? singular : `${singular}s`;
}

function truncationWarning(count: number, what: string, cap: number): string {
  const verb = count === 1 ? "was" : "were";
  return `${count} ${plural(count, what)} exceeded ${cap} characters and ${verb} truncated.`;
}

interface TruncationCounts {
  groupNames: number;
  cardTitles: number;
  cardDescriptions: number;
  labelNames: number;
  subtaskTitles: number;
  commentBodies: number;
}

export function trelloToImportDocument(
  board: TrelloBoard,
  options: TrelloConvertOptions = {}
): TrelloConversionResult {
  const nowIso = (options.now ?? new Date()).toISOString();
  const warnings: string[] = [];
  const truncated: TruncationCounts = {
    groupNames: 0,
    cardTitles: 0,
    cardDescriptions: 0,
    labelNames: 0,
    subtaskTitles: 0,
    commentBodies: 0,
  };

  let closedItemsSkipped = 0;
  let cardsMissingList = 0;
  let invalidDueDates = 0;
  let duplicateLabelNames = 0;
  let boardNameTruncated = false;
  let boardDescriptionTruncated = false;

  const listById = new Map(board.lists.map((list) => [list.id, list]));
  const openLists = byPos(board.lists.filter((list) => !list.closed));
  closedItemsSkipped += board.lists.length - openLists.length;

  const groupPositions = generateNKeysBetween(null, null, openLists.length);
  const taskGroups: ExportedTaskGroup[] = openLists.map((list, index) => {
    const createdAt = trelloIdToIsoDate(list.id, nowIso);
    return {
      id: list.id,
      name: truncate(list.name.trim() || "Untitled list", GROUP_NAME_MAX, () => {
        truncated.groupNames += 1;
      }),
      color: null,
      isCompletionGroup: false,
      position: groupPositions[index],
      createdAt,
      updatedAt: createdAt,
    };
  });

  const usedLabelNames = new Set<string>();
  const labels: ExportedLabel[] = board.labels.map((label) => {
    const baseName = truncate(
      label.name.trim() || labelNameFromColor(label.color),
      LABEL_NAME_MAX,
      () => {
        truncated.labelNames += 1;
      }
    );
    let name = baseName;
    if (usedLabelNames.has(name)) {
      duplicateLabelNames += 1;
      for (let n = 2; usedLabelNames.has(name); n += 1) {
        const suffix = ` (${n})`;
        name = truncate(baseName, LABEL_NAME_MAX - suffix.length) + suffix;
      }
    }
    usedLabelNames.add(name);
    return {
      id: label.id,
      name,
      color: trelloColorToLabelColor(label.color),
      createdAt: trelloIdToIsoDate(label.id, nowIso),
    };
  });
  const labelIdSet = new Set(labels.map((label) => label.id));

  const checklistsByCard = new Map<string, TrelloBoard["checklists"]>();
  for (const checklist of board.checklists) {
    if (!checklist.idCard) continue;
    const bucket = checklistsByCard.get(checklist.idCard);
    if (bucket) bucket.push(checklist);
    else checklistsByCard.set(checklist.idCard, [checklist]);
  }

  const commentsByCard = new Map<string, ExportedComment[]>();
  for (const action of board.actions) {
    if (action.type !== "commentCard") continue;
    const cardId = action.data?.card?.id;
    const text = action.data?.text?.trim();
    if (!cardId || !text) continue;
    const author =
      action.memberCreator?.fullName?.trim() ||
      action.memberCreator?.username?.trim() ||
      "Unknown member";
    const when = normalizeIsoDate(action.date) ?? nowIso;
    const comment: ExportedComment = {
      body: truncate(`**${author}:** ${text}`, COMMENT_BODY_MAX, () => {
        truncated.commentBodies += 1;
      }),
      authorRef: null,
      createdAt: when,
      updatedAt: when,
    };
    const bucket = commentsByCard.get(cardId);
    if (bucket) bucket.push(comment);
    else commentsByCard.set(cardId, [comment]);
  }
  for (const bucket of commentsByCard.values()) {
    bucket.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  }

  const cardsByList = new Map<string, TrelloBoard["cards"]>();
  for (const card of board.cards) {
    if (card.closed) {
      closedItemsSkipped += 1;
      continue;
    }
    const list = card.idList ? listById.get(card.idList) : undefined;
    if (!list) {
      closedItemsSkipped += 1;
      cardsMissingList += 1;
      continue;
    }
    if (list.closed) {
      closedItemsSkipped += 1;
      continue;
    }
    const bucket = cardsByList.get(list.id);
    if (bucket) bucket.push(card);
    else cardsByList.set(list.id, [card]);
  }

  const tasks: ExportedTask[] = [];
  for (const list of openLists) {
    const cards = byPos(cardsByList.get(list.id) ?? []);
    const positions = generateNKeysBetween(null, null, cards.length);
    cards.forEach((card, index) => {
      let dueDate: string | null = null;
      if (card.due) {
        dueDate = normalizeIsoDate(card.due);
        if (dueDate === null) invalidDueDates += 1;
      }
      const description = card.desc?.trim()
        ? truncate(card.desc.trim(), TASK_DESCRIPTION_MAX, () => {
            truncated.cardDescriptions += 1;
          })
        : null;
      const createdAt = trelloIdToIsoDate(card.id, nowIso);
      const labelIds = [...new Set(card.idLabels)].filter((id) => labelIdSet.has(id));
      tasks.push({
        id: card.id,
        taskGroupId: list.id,
        title: truncate(card.name.trim() || "Untitled card", TASK_TITLE_MAX, () => {
          truncated.cardTitles += 1;
        }),
        description,
        assigneeRef: null,
        priority: "none",
        completed: card.dueComplete,
        completedAt: null,
        completedByRef: null,
        startDate: null,
        dueDate,
        cost: null,
        icon: null,
        coverImage: null,
        coverUnsplash: null,
        recurrenceRule: null,
        recurrenceParentId: null,
        recurrenceSeriesId: null,
        sourceUid: null,
        position: positions[index],
        createdAt,
        updatedAt: normalizeIsoDate(card.dateLastActivity) ?? createdAt,
        labelIds,
        subtasks: buildSubtasks(checklistsByCard.get(card.id) ?? [], nowIso, truncated),
        comments: commentsByCard.get(card.id) ?? [],
        attachments: [],
      });
    });
  }

  const boardId = board.id ?? "trello-board";
  const projectCreatedAt = trelloIdToIsoDate(board.id, nowIso);
  const boardDesc = board.desc?.trim() ?? "";
  const project: ExportedProject = {
    id: boardId,
    name: truncate(board.name.trim() || "Imported Trello board", PROJECT_NAME_MAX, () => {
      boardNameTruncated = true;
    }),
    description: boardDesc
      ? truncate(boardDesc, PROJECT_DESCRIPTION_MAX, () => {
          boardDescriptionTruncated = true;
        })
      : null,
    status: "active",
    icon: null,
    coverImage: null,
    coverUnsplash: null,
    theme: null,
    budget: null,
    autoAssignCreator: false,
    position: null,
    createdAt: projectCreatedAt,
    updatedAt: normalizeIsoDate(board.dateLastActivity) ?? projectCreatedAt,
    members: [],
    taskGroups,
    labels,
    tasks,
  };

  if (boardNameTruncated) {
    warnings.push(truncationWarning(1, "board name", PROJECT_NAME_MAX));
  }
  if (boardDescriptionTruncated) {
    warnings.push(truncationWarning(1, "board description", PROJECT_DESCRIPTION_MAX));
  }
  if (truncated.groupNames > 0) {
    warnings.push(truncationWarning(truncated.groupNames, "list name", GROUP_NAME_MAX));
  }
  if (truncated.cardTitles > 0) {
    warnings.push(truncationWarning(truncated.cardTitles, "card title", TASK_TITLE_MAX));
  }
  if (truncated.cardDescriptions > 0) {
    warnings.push(
      truncationWarning(truncated.cardDescriptions, "card description", TASK_DESCRIPTION_MAX)
    );
  }
  if (truncated.labelNames > 0) {
    warnings.push(truncationWarning(truncated.labelNames, "label name", LABEL_NAME_MAX));
  }
  if (truncated.subtaskTitles > 0) {
    warnings.push(truncationWarning(truncated.subtaskTitles, "checklist item", SUBTASK_TITLE_MAX));
  }
  if (truncated.commentBodies > 0) {
    warnings.push(truncationWarning(truncated.commentBodies, "comment", COMMENT_BODY_MAX));
  }
  if (duplicateLabelNames > 0) {
    warnings.push(
      `${duplicateLabelNames} duplicate label ${plural(duplicateLabelNames, "name")} ` +
        `renamed with a numeric suffix (label names must be unique within a project).`
    );
  }
  if (invalidDueDates > 0) {
    warnings.push(
      `${invalidDueDates} card due ${plural(invalidDueDates, "date")} could not be parsed and ` +
        `${invalidDueDates === 1 ? "was" : "were"} cleared.`
    );
  }
  if (cardsMissingList > 0) {
    warnings.push(
      `${cardsMissingList} ${plural(cardsMissingList, "card")} referenced a list that is not in ` +
        `the export and ${cardsMissingList === 1 ? "was" : "were"} skipped.`
    );
  }
  if (board.members.length > 0) {
    warnings.push(
      `Board has ${board.members.length} ${plural(board.members.length, "member")}; Trello ` +
        `exports do not include email addresses, so all imported tasks are unassigned and ` +
        `comment authors are noted in the comment text.`
    );
  }

  return {
    document: {
      users: [],
      projects: [project],
    },
    closedItemsSkipped,
    warnings,
  };
}

function buildSubtasks(
  checklists: TrelloBoard["checklists"],
  nowIso: string,
  truncated: TruncationCounts
): ExportedSubtask[] {
  const ordered = byPos(checklists);
  const usePrefix = ordered.length > 1;
  const entries: Array<Omit<ExportedSubtask, "position">> = [];
  for (const checklist of ordered) {
    const checklistName = checklist.name.trim();
    for (const item of byPos(checklist.checkItems)) {
      const itemName = item.name.trim() || "Untitled item";
      const title = usePrefix && checklistName ? `${checklistName}: ${itemName}` : itemName;
      entries.push({
        title: truncate(title, SUBTASK_TITLE_MAX, () => {
          truncated.subtaskTitles += 1;
        }),
        completed: item.state === "complete",
        createdAt: trelloIdToIsoDate(item.id, nowIso),
      });
    }
  }
  const positions = generateNKeysBetween(null, null, entries.length);
  return entries.map((entry, index) => ({ ...entry, position: positions[index] }));
}
