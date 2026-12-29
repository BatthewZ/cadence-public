# Toast

Notification toast system consisting of a `Toast` display component, a `ToastProvider` context wrapper, and a `useToast` hook for imperatively triggering toasts from anywhere in the component tree.

**Source:** `src/web/components/ui/Toast.tsx`, `src/web/components/ui/ToastContext.tsx`

## Architecture

1. **`ToastProvider`** -- Wrap your app (or a subtree) in this provider. It keeps the toasts and shows them at the bottom right.
2. **`useToast()`** -- Hook that returns the toast API. Must be called inside a `ToastProvider`.
3. **`Toast`** -- The visual toast component (used internally by the provider; you typically do not render it directly).

## useToast API

```ts
const { toast, dismiss, dismissAll } = useToast();
```

| Method       | Signature                                             | Description                            |
| ------------ | ----------------------------------------------------- | -------------------------------------- |
| `toast`      | `(message: string, options?: ToastOptions) => string` | Show a toast and return its unique ID. |
| `dismiss`    | `(id: string) => void`                                | Dismiss a specific toast by ID.        |
| `dismissAll` | `() => void`                                          | Dismiss all visible toasts.            |

### ToastOptions

| Option     | Type                                          | Default  | Description                                                                |
| ---------- | --------------------------------------------- | -------- | -------------------------------------------------------------------------- |
| `variant`  | `"success" \| "warning" \| "error" \| "info"` | `"info"` | Visual variant.                                                            |
| `title`    | `string`                                      | --       | Optional bold title.                                                       |
| `duration` | `number`                                      | `5000`   | Auto-dismiss delay in milliseconds. Set to `0` to disable auto-dismiss.    |
| `action`   | `ToastAction`                                 | --       | Optional action button rendered inside the toast. See `ToastAction` below. |

### ToastAction

| Property  | Type         | Description                                                                                                  |
| --------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| `label`   | `string`     | Text displayed on the action button (e.g., `"Undo"`).                                                        |
| `onClick` | `() => void` | Callback fired when the action button is clicked. The toast is automatically dismissed after `onClick` runs. |

### Behavior

- Maximum **5** toasts visible at once. When a new toast exceeds the limit, the oldest is automatically dismissed.
- Toasts auto-dismiss after `5000ms` by default. The timer stops while the toast has keyboard focus and starts again when it loses it.
- Dismiss animation lasts `300ms` before the toast is removed from the DOM.
- Toasts stay above dialogs. The layer moves into the topmost open dialog, because a modal makes the rest of the page inert and a toast's button there couldn't be used.

## Usage

### Setup: Wrap Your App

```tsx
import { ToastProvider } from "@/web/components/ui/ToastContext";

function App() {
  return (
    <ToastProvider>
      <YourAppContent />
    </ToastProvider>
  );
}
```

### Triggering Toasts

```tsx
import { useToast } from "@/web/components/ui/ToastContext";
import { Button } from "@/web/components/ui/Button";

function SaveButton() {
  const { toast } = useToast();

  const handleSave = async () => {
    try {
      await saveData();
      toast("Your changes have been saved.", { variant: "success" });
    } catch {
      toast("Failed to save. Please try again.", { variant: "error" });
    }
  };

  return <Button onClick={handleSave}>Save</Button>;
}
```

### All Variants

```tsx
const { toast } = useToast();

toast("File uploaded successfully.", { variant: "success", title: "Upload complete" });
toast("Your session will expire soon.", { variant: "warning", title: "Warning" });
toast("Could not connect to server.", { variant: "error", title: "Connection error" });
toast("A new version is available.", { variant: "info" });
```

### Custom Duration

```tsx
const { toast } = useToast();

// Stays for 10 seconds
toast("This will stay longer.", { duration: 10000 });

// Never auto-dismisses
toast("Dismiss me manually.", { duration: 0, variant: "warning" });
```

### With Action Button

```tsx
const { toast } = useToast();

// Toast with an undo action
toast("Item deleted.", {
  variant: "success",
  action: { label: "Undo", onClick: () => restoreItem() },
});
```

### Dismissing Programmatically

```tsx
const { toast, dismiss, dismissAll } = useToast();

const id = toast("Processing...", { variant: "info", duration: 0 });

// Later, dismiss that specific toast
dismiss(id);

// Or dismiss everything
dismissAll();
```
