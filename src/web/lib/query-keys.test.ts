import { describe, expect, it } from "vitest";

import { queryKeys } from "./query-keys";

describe("queryKeys", () => {
  describe("tasks.all", () => {
    it("is the shared root of every per-task key", () => {
      const root = queryKeys.tasks.all;
      expect(root).toEqual(["tasks"]);

      for (const key of [
        queryKeys.tasks.detail("task-1"),
        queryKeys.tasks.activity("task-1"),
        queryKeys.tasks.comments("task-1"),
        queryKeys.tasks.attachments("task-1"),
      ]) {
        expect(key.slice(0, root.length)).toEqual(root);
      }
    });

    it("does not collide with the project-scoped task list key", () => {
      expect(queryKeys.projects.tasks("proj-1").slice(0, 1)).not.toEqual(queryKeys.tasks.all);
    });
  });

  describe("tasks.comments", () => {
    it("returns the correct key structure", () => {
      expect(queryKeys.tasks.comments("task-1")).toEqual(["tasks", "task-1", "comments"]);
    });

    it("produces distinct keys for different task ids", () => {
      expect(queryKeys.tasks.comments("a")).not.toEqual(queryKeys.tasks.comments("b"));
    });

    it("shares a common prefix with tasks.detail for invalidation", () => {
      const commentsKey = queryKeys.tasks.comments("task-1");
      const detailKey = queryKeys.tasks.detail("task-1");
      expect(commentsKey.slice(0, 2)).toEqual(detailKey);
    });
  });

  describe("tasks.activity", () => {
    it("returns the correct key structure", () => {
      expect(queryKeys.tasks.activity("task-1")).toEqual(["tasks", "task-1", "activity"]);
    });

    it("produces distinct keys for different task ids", () => {
      expect(queryKeys.tasks.activity("a")).not.toEqual(queryKeys.tasks.activity("b"));
    });

    it("shares a common prefix with tasks.detail for invalidation", () => {
      const activityKey = queryKeys.tasks.activity("task-1");
      const detailKey = queryKeys.tasks.detail("task-1");
      expect(activityKey.slice(0, 2)).toEqual(detailKey);
    });

    it("is distinct from tasks.comments for the same task", () => {
      expect(queryKeys.tasks.activity("task-1")).not.toEqual(queryKeys.tasks.comments("task-1"));
    });
  });

  describe("projects.savedViews", () => {
    it("returns the correct key structure", () => {
      expect(queryKeys.projects.savedViews("proj-1")).toEqual([
        "projects",
        "proj-1",
        "saved-views",
      ]);
    });

    it("produces distinct keys for different project ids", () => {
      expect(queryKeys.projects.savedViews("a")).not.toEqual(queryKeys.projects.savedViews("b"));
    });

    it("shares a common prefix with projects.detail for invalidation", () => {
      const savedViewsKey = queryKeys.projects.savedViews("proj-1");
      const detailKey = queryKeys.projects.detail("proj-1");
      expect(savedViewsKey.slice(0, 2)).toEqual(detailKey);
    });

    it("is distinct from other project sub-resources for the same project", () => {
      expect(queryKeys.projects.savedViews("proj-1")).not.toEqual(
        queryKeys.projects.labels("proj-1")
      );
      expect(queryKeys.projects.savedViews("proj-1")).not.toEqual(
        queryKeys.projects.tasks("proj-1")
      );
    });
  });

  describe("workspaces.dashboardUpcoming", () => {
    it("returns the correct key structure", () => {
      expect(queryKeys.workspaces.dashboardUpcoming("ws-1")).toEqual([
        "workspaces",
        "ws-1",
        "dashboard",
        "upcoming",
      ]);
    });

    it("produces distinct keys for different workspace ids", () => {
      expect(queryKeys.workspaces.dashboardUpcoming("ws-1")).not.toEqual(
        queryKeys.workspaces.dashboardUpcoming("ws-2")
      );
    });

    it("shares a common prefix with workspaces.dashboard for invalidation", () => {
      const upcomingKey = queryKeys.workspaces.dashboardUpcoming("ws-1");
      const dashboardKey = queryKeys.workspaces.dashboard("ws-1");
      expect(upcomingKey.slice(0, 3)).toEqual(dashboardKey);
    });

    it("is distinct from dashboardMyTasks for the same workspace", () => {
      expect(queryKeys.workspaces.dashboardUpcoming("ws-1")).not.toEqual(
        queryKeys.workspaces.dashboardMyTasks("ws-1")
      );
    });
  });

  describe("notifications.list", () => {
    it("returns the correct key structure without filters", () => {
      expect(queryKeys.notifications.list()).toEqual(["notifications", "list", undefined]);
    });

    it("returns the correct key structure with filters", () => {
      expect(queryKeys.notifications.list({ unreadOnly: true })).toEqual([
        "notifications",
        "list",
        { unreadOnly: true },
      ]);
    });

    it("produces distinct keys for different filter states", () => {
      expect(queryKeys.notifications.list({ unreadOnly: true })).not.toEqual(
        queryKeys.notifications.list({ unreadOnly: false })
      );
    });
  });

  describe("dashboardMyTasks", () => {
    it("always includes the period segment in the key", () => {
      const withoutPeriod = queryKeys.workspaces.dashboardMyTasks("ws-1");
      const withPeriod = queryKeys.workspaces.dashboardMyTasks("ws-1", "week");

      expect(withoutPeriod).toHaveLength(withPeriod.length);
    });

    const EMPTY_FILTERS_SEGMENT = {
      priority: [],
      dueDateFrom: "",
      dueDateTo: "",
      noDueDate: false,
      label: [],
      noLabel: false,
    };

    it('defaults to "all" period with empty filter segments when no params provided', () => {
      const key = queryKeys.workspaces.dashboardMyTasks("ws-1");
      expect(key).toEqual([
        "workspaces",
        "ws-1",
        "dashboard",
        "my-tasks",
        "all",
        "",
        "",
        EMPTY_FILTERS_SEGMENT,
      ]);
    });

    it("includes the provided period in the key", () => {
      expect(queryKeys.workspaces.dashboardMyTasks("ws-1", "week")).toEqual([
        "workspaces",
        "ws-1",
        "dashboard",
        "my-tasks",
        "week",
        "",
        "",
        EMPTY_FILTERS_SEGMENT,
      ]);

      expect(queryKeys.workspaces.dashboardMyTasks("ws-1", "month")).toEqual([
        "workspaces",
        "ws-1",
        "dashboard",
        "my-tasks",
        "month",
        "",
        "",
        EMPTY_FILTERS_SEGMENT,
      ]);
    });

    it("produces distinct keys for different filter combinations", () => {
      const allKey = queryKeys.workspaces.dashboardMyTasks("ws-1");
      const weekKey = queryKeys.workspaces.dashboardMyTasks("ws-1", "week");
      const monthKey = queryKeys.workspaces.dashboardMyTasks("ws-1", "month");
      const projectFiltered = queryKeys.workspaces.dashboardMyTasks("ws-1", "week", ["p1"]);
      const projectAndGroupFiltered = queryKeys.workspaces.dashboardMyTasks(
        "ws-1",
        "week",
        ["p1"],
        ["g1"]
      );

      expect(allKey).not.toEqual(weekKey);
      expect(allKey).not.toEqual(monthKey);
      expect(weekKey).not.toEqual(monthKey);
      expect(weekKey).not.toEqual(projectFiltered);
      expect(projectFiltered).not.toEqual(projectAndGroupFiltered);
    });

    it("produces distinct keys for every new filter dimension", () => {
      const base = queryKeys.workspaces.dashboardMyTasks("ws-1", "week");
      const variants = [
        queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
          priorities: ["urgent"],
        }),
        queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
          dueDateFrom: "2026-06-01",
        }),
        queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
          dueDateTo: "2026-06-30",
        }),
        queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
          noDueDate: true,
        }),
        queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
          labelNames: ["Bug"],
        }),
        queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
          noLabel: true,
        }),
      ];

      for (const variant of variants) {
        expect(variant).not.toEqual(base);
      }
      for (let i = 0; i < variants.length; i++) {
        for (let j = i + 1; j < variants.length; j++) {
          expect(variants[i]).not.toEqual(variants[j]);
        }
      }
    });

    it("is stable under array reordering (sorted before keying)", () => {
      const a = queryKeys.workspaces.dashboardMyTasks("ws-1", "week", ["p2", "p1"], [], {
        priorities: ["urgent", "high"],
        labelNames: ["Frontend", "Bug"],
      });
      const b = queryKeys.workspaces.dashboardMyTasks("ws-1", "week", ["p1", "p2"], [], {
        priorities: ["high", "urgent"],
        labelNames: ["Bug", "Frontend"],
      });
      expect(a).toEqual(b);
    });

    it("distinguishes label-name lists that a string join would collide", () => {
      const joined = queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
        labelNames: ["a,b"],
      });
      const separate = queryKeys.workspaces.dashboardMyTasks("ws-1", "week", [], [], {
        labelNames: ["a", "b"],
      });
      expect(joined).not.toEqual(separate);
    });

    it("shares a common prefix for invalidation", () => {
      const allKey = queryKeys.workspaces.dashboardMyTasks("ws-1");
      const weekKey = queryKeys.workspaces.dashboardMyTasks("ws-1", "week");
      const filteredKey = queryKeys.workspaces.dashboardMyTasks("ws-1", "week", ["p1"], ["g1"]);
      const prefix = queryKeys.workspaces.dashboardMyTasksPrefix("ws-1");

      expect(allKey.slice(0, 4)).toEqual(prefix);
      expect(weekKey.slice(0, 4)).toEqual(prefix);
      expect(filteredKey.slice(0, 4)).toEqual(prefix);
    });

    it("dashboardMyTasksPrefix returns the 4-segment key without period", () => {
      expect(queryKeys.workspaces.dashboardMyTasksPrefix("ws-1")).toEqual([
        "workspaces",
        "ws-1",
        "dashboard",
        "my-tasks",
      ]);
    });
  });
});
