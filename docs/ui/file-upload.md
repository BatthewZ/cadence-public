# FileUpload

A drag-and-drop file upload dropzone component with keyboard accessibility. CSS-only styling, no JS animation libraries.

**Source:** `src/web/components/ui/FileUpload.tsx`
**Styles:** `src/web/style/components/file-upload.css`

## Behavior

- **Drag and drop:** Files dropped onto the zone are validated against `accept` and `maxSize` before being passed to `onFilesSelected`.
- **Browse:** Clicking or pressing Enter/Space opens the native file picker.
- **Validation:** Files that don't match `accept` or exceed `maxSize` are silently filtered out.
- **States:** Visual feedback via CSS classes for drag-over, uploading, success, error, and disabled states.
- **Accessibility:** Uses `role="button"` with `tabIndex={0}`, keyboard-operable, `aria-label="Upload file"`.

## Usage

```tsx
import { FileUpload } from "@/web/components/ui";

function DocumentUpload() {
  return (
    <FileUpload
      accept={["application/pdf", "image/png"]}
      maxSize={5 * 1024 * 1024}
      onFilesSelected={(files) => console.log(files)}
      hint="PDF or PNG, up to 5 MB"
    />
  );
}
```
