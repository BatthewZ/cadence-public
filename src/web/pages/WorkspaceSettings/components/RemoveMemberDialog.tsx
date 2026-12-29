import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";

export function RemoveMemberDialog({
  open,
  onClose,
  onConfirm,
  removing,
  memberName,
  memberEmail,
  workspaceName,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  removing: boolean;
  memberName: string;
  memberEmail: string;
  workspaceName: string;
}) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      title="Remove Member"
      confirmLabel="Remove"
      confirmingLabel="Removing..."
      confirming={removing}
    >
      Remove <strong>{memberName}</strong>
      {memberEmail ? (
        <>
          {" "}
          (<span className="break-all">{memberEmail}</span>)
        </>
      ) : null}{" "}
      from <strong>{workspaceName}</strong>? They will lose access to all projects and tasks.
    </ConfirmDialog>
  );
}
