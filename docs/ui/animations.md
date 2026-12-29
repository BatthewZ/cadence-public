# Animation Components

Behavioral wrappers that control how and when other components appear, move, and transition. These primitives have no visual opinion of their own -- they orchestrate CSS animations and IntersectionObserver.

**Shared rules for all animation primitives:**

- Respect `prefers-reduced-motion: reduce` -- disable or minimize all motion.
- Accept `className` for composition.
- Use `forwardRef`.
- No JS animation libraries -- CSS animations + IntersectionObserver only.

---

## ScrollReveal

IntersectionObserver-based wrapper that animates children into view when they scroll into the viewport.

**Source:** `src/web/components/animation/ScrollReveal.tsx`

### Behavior

- Before the element enters the viewport, it has the class `scroll-reveal-hidden` (making it invisible).
- When the IntersectionObserver fires, the `scroll-reveal-hidden` class is removed and the animation class (e.g., `fade-up`) is added.
- If `delay > 0`, it is applied via inline `animationDelay` and `animationFillMode: "backwards"`.
- If `once` is `true` (default), the observer disconnects after the first intersection.
- If `once` is `false`, the element re-hides when it scrolls out and re-animates on re-entry.
- Uses `--MOTION-DURATION-ENTER` and `--MOTION-EASE-ENTER` for animation timing.
- **Reduced motion:** Element appears immediately with no animation.

### Animation Class Map

| `animation` Prop | CSS Class Applied |
| ---------------- | ----------------- |
| `"fade-up"`      | `fade-up`         |
| `"fade-in"`      | `fade-in`         |
| `"fade-left"`    | `fade-left`       |
| `"fade-right"`   | `fade-right`      |
| `"scale"`        | `scale-in`        |

### Usage

```tsx
import { ScrollReveal } from "@/web/components/animation/ScrollReveal";

{
  /* Default fade-up on scroll */
}
<ScrollReveal>
  <h2>This heading fades up into view</h2>
</ScrollReveal>;

{
  /* Fade in from the right */
}
<ScrollReveal animation="fade-right">
  <p>Slides in from the right</p>
</ScrollReveal>;

{
  /* Scale up with a delay */
}
<ScrollReveal animation="scale" delay={200}>
  <div>Pops in after 200ms</div>
</ScrollReveal>;

{
  /* Re-animate every time it enters the viewport */
}
<ScrollReveal once={false} animation="fade-in">
  <div>Fades in every time you scroll past</div>
</ScrollReveal>;

{
  /* Trigger earlier with negative rootMargin */
}
<ScrollReveal rootMargin="-100px" threshold={0.2}>
  <div>Triggers 100px before entering the viewport</div>
</ScrollReveal>;

{
  /* Use a semantic element */
}
<ScrollReveal as="section" animation="fade-up">
  <h3>Section content</h3>
</ScrollReveal>;
```

---

## Changing the feel

Every animation component uses the [motion tokens](../design-system/motion.md). Override them in a theme to change them all.
