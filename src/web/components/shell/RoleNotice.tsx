import type { ProjectPermissions } from "@/web/hooks/use-permissions";

import { LoadNotice } from "./LoadNotice";

type RoleNoticeProps = Pick<ProjectPermissions, "isResolved" | "rosterStatus" | "retryRoster"> & {
  className?: string;
};

export function RoleNotice({ isResolved, rosterStatus, retryRoster, className }: RoleNoticeProps) {
  if (isResolved) return null;
  return (
    <LoadNotice
      status={rosterStatus}
      retry={retryRoster}
      failed="Your role in this project didn’t load, so you can view it but not make changes."
      offline="Your role in this project isn’t saved on this device. You can make changes once you’re back online."
      className={className}
    />
  );
}
