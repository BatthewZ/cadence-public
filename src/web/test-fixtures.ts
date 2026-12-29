import { calendarDayToLocalDate, localToday } from "@/shared/lib/calendar-day";
import type {
  Comment,
  LabelWithCount,
  ProjectMember,
  Subtask,
  Task,
  TaskDetail,
  TaskGroup,
} from "@/shared/types/api";

const CREATED = "2026-01-01T00:00:00.000Z";

export function dueDateInDays(days: number): string {
  const date = calendarDayToLocalDate(localToday());
  date.setDate(date.getDate() + days);
  return `${localToday(date)}T00:00:00.000Z`;
}

const taskRow = {
  id: "task-1",
  projectId: "proj-1",
  taskGroupId: "group-1",
  title: "Task",
  description: null,
  assigneeId: null,
  priority: "none",
  completed: false,
  completedAt: null,
  completedBy: null,
  startDate: null,
  dueDate: null,
  cost: null,
  icon: null,
  recurrenceRule: null,
  recurrenceSeriesId: null,
  recurrenceParentId: null,
  sourceUid: null,
  position: "a0",
  createdAt: CREATED,
  updatedAt: CREATED,
} as const satisfies Task;

export const taskFixture = (overrides: Partial<Task> = {}): Task => ({ ...taskRow, ...overrides });

export const taskDetailFixture = (overrides: Partial<TaskDetail> = {}): TaskDetail => ({
  ...taskRow,
  subtasks: [],
  commentCount: 0,
  labels: [],
  ...overrides,
});

export const subtaskFixture = (overrides: Partial<Subtask> = {}): Subtask => ({
  id: "subtask-1",
  taskId: "task-1",
  title: "Subtask",
  completed: false,
  position: "a0",
  createdAt: CREATED,
  ...overrides,
});

export const commentFixture = (overrides: Partial<Comment> = {}): Comment => ({
  id: "comment-1",
  taskId: "task-1",
  authorId: "user-1",
  authorName: "Alice",
  body: "Comment",
  createdAt: CREATED,
  updatedAt: CREATED,
  ...overrides,
});

export const labelFixture = (overrides: Partial<LabelWithCount> = {}): LabelWithCount => ({
  id: "label-1",
  projectId: "proj-1",
  name: "Bug",
  color: "#ef4444",
  createdAt: CREATED,
  taskCount: 0,
  ...overrides,
});

export const taskGroupFixture = (overrides: Partial<TaskGroup> = {}): TaskGroup => ({
  id: "group-1",
  projectId: "proj-1",
  name: "To Do",
  color: null,
  isCompletionGroup: false,
  position: "a0",
  createdAt: CREATED,
  updatedAt: CREATED,
  ...overrides,
});

export const projectMemberFixture = ({
  userId = "user-1",
  user,
  ...overrides
}: Partial<Omit<ProjectMember, "user">> & {
  user?: Partial<ProjectMember["user"]>;
} = {}): ProjectMember => ({
  id: `member-${userId}`,
  projectId: "proj-1",
  userId,
  role: "member",
  addedAt: CREATED,
  ...overrides,
  user: { id: userId, name: "Alice", email: "alice@example.com", image: null, ...user },
});
