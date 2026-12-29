import {
  SkeletonActivityFeed,
  SkeletonBarListCard,
  SkeletonBreakdownCard,
  SkeletonListCard,
  SkeletonStatGrid,
} from "@/web/components/dashboard/SkeletonPrimitives";
import { Stack } from "@/web/components/layout";

export function DashboardSkeleton() {
  return (
    <Stack gap="r3">
      <SkeletonStatGrid count={3} gridClassName="grid grid-cols-1 gap-r4 sm:grid-cols-3" />

      <div className="grid grid-cols-1 gap-r4 md:grid-cols-3">
        <div className="md:col-span-2 space-y-[var(--spacing-r4)]">
          <SkeletonBreakdownCard />
          <SkeletonBarListCard titleWidth="w-32" rowCount={3} />
          <SkeletonListCard titleWidth="w-40" rowCount={3} />
        </div>
        <SkeletonActivityFeed rowCount={5} />
      </div>
    </Stack>
  );
}
