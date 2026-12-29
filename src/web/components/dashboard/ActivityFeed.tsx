import { History } from "lucide-react";
import type { ReactNode } from "react";

import { Row, Stack } from "@/web/components/layout";
import { Avatar, Button, Card, Skeleton, Text } from "@/web/components/ui";
import { formatRelativeTime, formatTokenAttribution } from "@/web/util/activity";

interface BaseActivityItem {
  id: string;
  taskId: string;
  taskTitle: string;
  actorName: string | null;
  actorImage: string | null;
  createdAt: string;
  apiTokenId?: string | null;
  tokenName?: string | null;
}

interface ActivityFeedRow<T extends BaseActivityItem> {
  key: string;
  activity: T;
  message: string;
}

interface ActivityFeedProps<T extends BaseActivityItem> {
  rows: ActivityFeedRow<T>[];
  isLoading: boolean;
  isError: boolean;
  hasNextPage: boolean | undefined;
  fetchNextPage: () => void;
  isFetchingNextPage: boolean;
  onTaskClick: (taskId: string) => void;
  renderExtra?: (activity: T) => ReactNode;
}

function ActivityFeed<T extends BaseActivityItem>({
  rows,
  isLoading,
  isError,
  hasNextPage,
  fetchNextPage,
  isFetchingNextPage,
  onTaskClick,
  renderExtra,
}: ActivityFeedProps<T>) {
  if (isLoading) {
    return (
      <Card>
        <Stack gap="r4">
          <Row gap="r5" align="center">
            <History size={16} className="text-fg-muted" />
            <Text variant="h6">Recent Activity</Text>
          </Row>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-start gap-r5">
              <Skeleton className="h-6 w-6 shrink-0 rounded-full" />
              <div className="flex-1 space-y-1">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-1/4" />
              </div>
            </div>
          ))}
        </Stack>
      </Card>
    );
  }

  if (isError) {
    return (
      <Card>
        <Stack gap="r4">
          <Row gap="r5" align="center">
            <History size={16} className="text-fg-muted" />
            <Text variant="h6">Recent Activity</Text>
          </Row>
          <Text variant="body-2" color="secondary">
            Failed to load activity.
          </Text>
        </Stack>
      </Card>
    );
  }

  return (
    <Card>
      <Stack gap="r4">
        <Row gap="r5" align="center">
          <History size={16} className="text-fg-muted" />
          <Text variant="h6">Recent Activity</Text>
        </Row>

        {rows.length === 0 ? (
          <Text variant="body-3" color="muted">
            No activity yet
          </Text>
        ) : (
          <div className="relative">
            {rows.length > 1 && (
              <div className="absolute left-3 top-6 bottom-6 w-px bg-border-default" />
            )}
            <div className="space-y-4">
              {rows.map((row) => {
                const { activity, message } = row;
                const tokenAttribution = formatTokenAttribution(activity);
                return (
                  <div key={row.key} className="relative flex items-start gap-r5">
                    <div className="relative z-10 shrink-0 rounded-full bg-surface-0">
                      <Avatar
                        size="xs"
                        name={activity.actorName ?? undefined}
                        src={activity.actorImage ?? undefined}
                      />
                    </div>
                    <div className="min-w-0 flex-1 pt-px">
                      <Text variant="body-3">
                        <span className="font-semibold">{activity.actorName ?? "Someone"}</span>
                        {tokenAttribution && (
                          <>
                            {" "}
                            <span className="text-fg-muted">{tokenAttribution}</span>
                          </>
                        )}{" "}
                        {message}
                      </Text>
                      <div className="flex items-center gap-r6 mt-0.5">
                        <button
                          type="button"
                          className="text-body-3 text-accent hover:underline cursor-pointer truncate max-w-48"
                          onClick={() => onTaskClick(activity.taskId)}
                        >
                          {activity.taskTitle}
                        </button>
                        {renderExtra && (
                          <Text variant="body-3" color="muted" className="shrink-0 text-[0.625rem]">
                            {renderExtra(activity)}
                          </Text>
                        )}
                        <Text variant="body-3" color="muted">
                          {formatRelativeTime(activity.createdAt)}
                        </Text>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {hasNextPage && (
              <div className="flex justify-center mt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                >
                  {isFetchingNextPage ? "Loading..." : "Load more"}
                </Button>
              </div>
            )}
          </div>
        )}
      </Stack>
    </Card>
  );
}

export { ActivityFeed };
export type { ActivityFeedRow, BaseActivityItem };
