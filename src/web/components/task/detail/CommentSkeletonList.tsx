import { Skeleton } from "@/web/components/ui";

const SKELETON_COUNT = [1, 2, 3] as const;

export function CommentSkeletonList() {
  return (
    <>
      {SKELETON_COUNT.map((i) => (
        <div key={i} className="rounded-md border border-border-default p-r4">
          <div className="flex items-center gap-r5 mb-r6">
            <Skeleton className="h-6 w-6 shrink-0 rounded-full" />
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-16 ml-auto" />
          </div>
          <Skeleton className="h-3 w-3/4" />
        </div>
      ))}
    </>
  );
}
