# Button

Interactive button component with multiple variants, sizes, and a polymorphic `as` prop for rendering as any HTML element or React component (e.g., a router `Link`).

**Source:** `src/web/components/ui/Button.tsx`

## Usage

### Basic Primary Button

```tsx
import { Button } from "@/web/components/ui/Button";

<Button>Save Changes</Button>;
```

### Variants

```tsx
<Button variant="primary">Primary</Button>
<Button variant="secondary">Secondary</Button>
<Button variant="ghost">Ghost</Button>
<Button variant="ghost-inverse">Ghost Inverse</Button>
<Button variant="danger">Delete Account</Button>
<Button variant="link">Learn more</Button>
```

### Sizes

```tsx
<Button size="sm">Small</Button>
<Button size="md">Medium</Button>
<Button size="lg">Large</Button>
```

### As a Router Link

Use the `as` prop to render the button as a different element. This is useful for navigation links that should look like buttons.

```tsx
import { Link } from "react-router-dom";
import { Button } from "@/web/components/ui/Button";

<Button as={Link} to="/dashboard" variant="primary" size="lg">
  Go to Dashboard
</Button>;
```

### Disabled State

```tsx
<Button disabled>Cannot Click</Button>
<Button variant="secondary" disabled>Disabled Secondary</Button>
```

### With Icons

Pair with Lucide React icons. The `inline-flex items-center` base class keeps the icon and text aligned.

```tsx
import { Plus, Trash2 } from "lucide-react";

<Button variant="primary" size="md">
  <Plus className="size-4 mr-r6" />
  Add Item
</Button>

<Button variant="danger" size="sm">
  <Trash2 className="size-4 mr-r6" />
  Remove
</Button>
```

### Full-Width Button

```tsx
<Button className="w-full" variant="primary" size="lg">
  Sign In
</Button>
```
