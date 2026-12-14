/**
 * The dev tools' modes (store.dev.mainView), in rail order. One list, read by
 * the app menu rail (SmileDevAppMenu.vue) and the `:` command palette
 * (palette/commands.js).
 *
 * - view: the store.dev.mainView value
 * - label: the rail's tooltip
 * - command / aliases: what you type in the command palette
 * - ruleAfter: the rail draws a line below this mode
 */
import { BookMarked, BugPlay, Database, Presentation, ShieldCheck, SlidersHorizontal } from 'lucide-vue-next'

export const DEV_MODES = [
  // What an audience sees. The rail draws a line under it: the modes below are for the developer.
  { view: 'presentation', icon: Presentation, label: 'Presentation mode', command: 'pres', aliases: ['presentation'], ruleAfter: true },
  { view: 'devmode', icon: BugPlay, label: 'Developer mode', command: 'dev', aliases: ['devmode', 'developer'] },
  { view: 'dashboard', icon: Database, label: 'Data dashboard', command: 'dashboard', aliases: ['dash'] },
  // Docs & Checks modes: dev server only (layouts/development.vue)
  ...(import.meta.dev
    ? [
        { view: 'docs', icon: BookMarked, label: 'Docs', command: 'docs', aliases: ['documentation'] },
        { view: 'checks', icon: ShieldCheck, label: 'Project checks', command: 'checks', aliases: ['check', 'doctor'] },
      ]
    : []),
  { view: 'config', icon: SlidersHorizontal, label: 'Build & deploy settings', command: 'config', aliases: ['settings', 'build'] },
]
