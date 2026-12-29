# Token Architecture

```
:root CSS variables                          -->  @theme inline mappings  -->  Tailwind utility classes
(e.g. --C-PRIMARY: oklch(0.2795 0.0368 260.03))  (--color-primary: var(...))   (bg-primary, text-primary)
```

### How it works

1. **Raw tokens** are defined as `--UPPER_CASE` CSS custom properties on `:root` in files under `src/web/style/tokens/`.
2. **Tailwind mappings** inside `@theme inline { }` blocks in the same files bridge CSS variables into Tailwind's theme system.
3. **Components** use standard Tailwind utility classes (`bg-primary`, `text-h1`, `gap-r3`) that reference these tokens.
4. **Theming** works by overriding `:root` variables in theme files under `src/web/style/themes/`. No component code changes needed.

### File structure

Under `src/web/style/`:

- `tokens/` -- one file per kind of token: colours, radius, shadows, transitions, motion, overlays, media
- `responsive/` -- spacing and type sizes, which change at 640px
- `themes/` -- one file per theme, overriding tokens
- `animations/` -- keyframes
- `components/` -- styles a component can't express with utility classes

A new file has to be imported in its folder's `index.css`.
