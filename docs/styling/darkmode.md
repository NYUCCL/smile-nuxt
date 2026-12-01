---
description: "Dark mode in SMILE experiments: setting it with VITE_COLOR_MODE or at runtime, things to consider for experiments, and the dev tools' theme controls."
---

# Dark Mode

Smile supports dark mode in a highly configurable way. Sometimes dark mode is
helpful for people to increase visibility for reading text. Other times though
dark mode might be undesirable because it alters the colors of an experiment in
a perceptually important way.

Smile allows customization of the dark mode settings for your experiment. You
can set it to always prefer light mode, always prefer dark mode, or to fall back
to the user's "system" setting, which is usually passed through by the browser.

## Configuration

The setting has three values:

| Value    | What participants see                                                         |
| -------- | ----------------------------------------------------------------------------- |
| `light`  | Always light, whatever their system prefers. **The default.**                 |
| `dark`   | Always dark.                                                                  |
| `system` | Their operating system / browser setting (`prefers-color-scheme`), live: if it changes mid-session, the page follows. `auto` means the same. |

Anything else (or leaving it unset) is `light`, since dark mode changes how
stimuli look and should be a deliberate choice.

### Environment Variable

Set `VITE_COLOR_MODE` in your project's `.env`:

```
VITE_COLOR_MODE = light    # Always use light mode
VITE_COLOR_MODE = dark     # Always use dark mode
VITE_COLOR_MODE = system   # Use system preference
```

### Runtime Configuration

Or set it in `design.js`, which overrides the environment variable:

```js
api.setRuntimeConfig('colorMode', 'light') // Always use light mode
api.setRuntimeConfig('colorMode', 'dark') // Always use dark mode
api.setRuntimeConfig('colorMode', 'system') // Use system preference
```

The mode is applied to the page's `<html>` element (the `dark` or `light`
class), so dialogs, menus and tooltips match the rest of the page. Style your
own components with Tailwind's `dark:` variant or the theme tokens
(`bg-background`, `text-foreground`, …) and they follow along.

## Experimental Considerations

When designing your experiment, consider whether dark mode is appropriate for
your specific use case:

- **Perceptual Studies**: Dark mode changes the contrast and color properties of
  the entire interface, which could interfere with visual perception
  experiments, color discrimination tasks, or studies involving visual stimuli
  where contrast is important.

- **Reading Studies**: Dark mode can improve readability and reduce eye strain
  for text-heavy experiments or long reading tasks.

- **General Use**: For most standard experiments, either mode works well, but
  consider your specific experimental requirements when making this choice.

## Developer Tools

The developer tools have their own theme settings, separate from the experiment:

- **Experiment preview mode**: The experiment preview starts in your experiment's
  configured `colorMode`. You can override the preview using the color mode
  button in the top toolbar or the dropdown in the right sidebar. That override
  affects only your local preview, not what participants see.
- **Dev tools mode**: The theme button at the bottom of the left app menu rail
  sets the mode for the developer tools themselves (`system`, `light`, or
  `dark`; defaults to `system`). It cycles `system` → `light` → `dark`, and you
  can also choose it in the Settings popover (gear icon on the left rail).
- **Dev tools palette**: Open the Settings popover (or run the palette command
  in the `:` command palette on the dev server) to pick from seven color
  palettes for the developer tools: **Smile** (default), **GitHub**, **Nord**,
  **Solarized**, **Catppuccin**, **Everforest**, and **London**. Each palette
  supports both light and dark modes.

Both the dev tools mode (`globalColorMode`), the palette (`devPalette`), and any
preview override (`experimentColorMode`) are stored in `store.dev` and saved in
your browser's dev cookie across reloads.

The dev tools' mode and palette are scoped to dev UI containers (`.sd-root`)
rather than `<html>`, so they do not alter the experiment preview's colors or
`dark:` styles. In participant-only production builds (`SMILE_DEV_TOOLS=exclude`),
the dev theme stylesheets are not included in the participant bundle.

In standalone presentation mode (`/presentation/`), the dark mode button in the
top toolbar toggles light, dark, and system mode for both the toolbar and the
presented page.
