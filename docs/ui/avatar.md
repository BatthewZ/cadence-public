# Avatar

User avatar component that displays an image with automatic fallback to initials derived from a `name` prop. Includes an optional status indicator dot. Pair with `AvatarGroup` for overlapping stacks with a `+N` overflow count.

**Source:** `src/web/components/ui/Avatar.tsx`

## Behavior

Initials are derived from the `name` prop:

- Single word: first character, uppercased (e.g., `"Alice"` becomes `"A"`).

- Multiple words: first character of the first and second word, uppercased (e.g., `"Jane Doe"` becomes `"JD"`).

In an `AvatarGroup`, each avatar gets a `ring-2 ring-surface-0` border for the "cutout" effect.

## Usage

### Avatar with Image

```tsx
import { Avatar } from "@/web/components/ui/Avatar";

<Avatar src="/images/user.jpg" name="Jane Doe" />;
```

### Initials Fallback

When no `src` is provided or the image fails to load, initials are displayed.

```tsx
<Avatar name="Jane Doe" />
<Avatar name="Alice" />
```

### All Sizes

```tsx
<Avatar name="JD" size="xs" />
<Avatar name="JD" size="sm" />
<Avatar name="JD" size="md" />
<Avatar name="JD" size="lg" />
<Avatar name="JD" size="xl" />
```

### Status Indicator

```tsx
<Avatar name="Jane Doe" src="/images/user.jpg" status="online" />
<Avatar name="Bob Smith" status="away" />
<Avatar name="Eve" status="offline" />
```

### AvatarGroup

```tsx
import { Avatar, AvatarGroup } from "@/web/components/ui/Avatar";

<AvatarGroup max={3} size="md">
  <Avatar name="Alice" src="/images/alice.jpg" />
  <Avatar name="Bob" src="/images/bob.jpg" />
  <Avatar name="Charlie" />
  <Avatar name="Diana" />
  <Avatar name="Eve" />
</AvatarGroup>;
{
  /* Renders 3 avatars + a "+2" overflow indicator */
}
```

### AvatarGroup Without Limit

```tsx
<AvatarGroup size="sm">
  <Avatar name="Alice" />
  <Avatar name="Bob" />
  <Avatar name="Charlie" />
</AvatarGroup>
```
