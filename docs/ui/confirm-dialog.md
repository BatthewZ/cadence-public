# ConfirmDialog

A pre-built confirmation modal for destructive actions. Wraps the base [`Dialog`](dialog.md) component with a title, description, Cancel button, and a danger-variant Confirm button.

**Source:** `src/web/components/ui/ConfirmDialog.tsx`

While `confirming` is true both buttons are disabled. If the action fails, keep the dialog open and pass the reason as `error`: it is shown above the buttons, where the person is looking.

## Usage

```tsx
import { useState } from "react";
import { ConfirmDialog } from "@/web/components/ui";

function DeleteProjectButton({ onDelete }: { onDelete: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleConfirm = async () => {
    setDeleting(true);
    await onDelete();
    setOpen(false);
    setDeleting(false);
  };

  return (
    <>
      <button onClick={() => setOpen(true)}>Delete Project</button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={handleConfirm}
        title="Delete project?"
        confirming={deleting}
      >
        This action cannot be undone. All tasks and data will be permanently removed.
      </ConfirmDialog>
    </>
  );
}
```
