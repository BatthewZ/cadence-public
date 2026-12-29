import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";

interface RevokeTokenConfirmationProps {
  open: boolean;
  tokenName: string | undefined;
  onClose: () => void;
  onConfirm: () => void;
  isPending: boolean;
}

export function RevokeTokenConfirmation({
  open,
  tokenName,
  onClose,
  onConfirm,
  isPending,
}: RevokeTokenConfirmationProps) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      title="Revoke API Token"
      confirmLabel="Revoke Token"
      confirmingLabel="Revoking..."
      confirming={isPending}
    >
      Revoke <strong>{tokenName ?? "this token"}</strong>? Any integration using it will immediately
      start receiving <strong>401 Unauthorized</strong> errors. This action cannot be undone.
    </ConfirmDialog>
  );
}
