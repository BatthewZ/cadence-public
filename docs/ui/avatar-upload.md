# AvatarUpload

A circular avatar upload component that wraps the [`Avatar`](avatar.md) component with click-to-upload behavior, optimistic preview, and a hover overlay.

**Source:** `src/web/pages/Settings/components/AvatarUpload.tsx`

## Behavior

1. **Click/keyboard** opens the native file picker (JPEG, PNG, GIF, WebP only).
2. **Client-side validation** checks file type and size (max 2 MB) via [`useFileUpload`](hooks.md#usefileupload).
3. **Optimistic preview** shows the selected image immediately via `URL.createObjectURL`.
4. **Upload** sends the file as `multipart/form-data` to `PUT /api/users/me/avatar`.
5. **On success**, the preview URL is replaced with the permanent server URL and `onUploadComplete` fires.
6. **On failure**, the preview reverts to the original `src`.

## Hover Overlay

A semi-transparent overlay with a camera icon appears on hover/focus. During upload, it shows a spinning indicator.

## Error Display

Validation and upload errors appear as a tooltip below the avatar via `role="alert"`.

## Dependencies

- [`Avatar`](avatar.md) -- renders the avatar image/initials
- [`useFileUpload`](hooks.md#usefileupload) -- manages upload state and API call
- `src/shared/schemas/upload.ts` -- `ALLOWED_IMAGE_TYPES`, `MAX_AVATAR_SIZE`

## Usage

```tsx
import { AvatarUpload } from "@/web/pages/Settings/components/AvatarUpload";

function ProfileSettings({ user }) {
  return (
    <AvatarUpload
      src={user.image}
      name={user.name}
      size="xl"
      onUploadComplete={(data) => console.log("Uploaded:", data.upload.url)}
    />
  );
}
```
