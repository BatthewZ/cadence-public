import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";

import type { SignOutFlow, UnsyncedChanges } from "./use-sign-out";

function describeLoss(unsynced: UnsyncedChanges): string {
  if (unsynced === "unknown") {
    return "There may be changes that haven't synced: the ones saved on this device can't be read right now. Signing out deletes them from this device.";
  }
  return unsynced === 1
    ? "1 change hasn't synced yet. Signing out deletes it from this device."
    : `${unsynced} changes haven't synced yet. Signing out deletes them from this device.`;
}

export function UnsyncedSignOutDialog({ flow }: { flow: SignOutFlow }) {
  return (
    <ConfirmDialog
      open={flow.confirming !== null}
      onClose={flow.cancel}
      onConfirm={flow.confirm}
      title="Sign out with unsynced changes?"
      confirmLabel="Sign out anyway"
      confirmingLabel="Signing out…"
      confirming={flow.signingOut}
    >
      {flow.confirming !== null && describeLoss(flow.confirming)}
    </ConfirmDialog>
  );
}
