// The colour themes of each mode; the first is the default. Their colours are in app/assets/css.
export const THEMES = {
  light: [
    { id: 'confetti-light', name: 'Confetti Light' },
    { id: 'solarized-light', name: 'Solarized Light' },
    { id: 'quiet-light', name: 'Quiet Light' },
    { id: 'tokyo-day', name: 'Tokyo Night Day' },
    { id: 'alucard', name: 'Alucard' },
    { id: 'latte', name: 'Catppuccin Latte' },
    { id: 'github-light', name: 'GitHub Light' },
    { id: 'high-contrast-light', name: 'High Contrast Light' },
    { id: 'rose-pine-dawn', name: 'Rosé Pine Dawn' },
    { id: 'nord-light', name: 'Nord Light' },
    { id: 'gruvbox-light', name: 'Gruvbox Light' },
    { id: 'everforest-light', name: 'Everforest Light' },
    { id: 'redgreen-light', name: 'Red-green Light', colorBlind: true },
    { id: 'blueyellow-light', name: 'Blue-yellow Light', colorBlind: true }
  ],
  dark: [
    { id: 'confetti-dark', name: 'Confetti Dark' },
    { id: 'cyberpunk', name: 'Cyberpunk' },
    { id: 'tokyo-night', name: 'Tokyo Night' },
    { id: 'dracula', name: 'Dracula' },
    { id: 'monokai', name: 'Monokai' },
    { id: 'abyss', name: 'Abyss' },
    { id: 'solarized-dark', name: 'Solarized Dark' },
    { id: 'high-contrast', name: 'High Contrast' },
    { id: 'mocha', name: 'Catppuccin Mocha' },
    { id: 'github-dark', name: 'GitHub Dark' },
    { id: 'rose-pine', name: 'Rosé Pine' },
    { id: 'nord', name: 'Nord' },
    { id: 'gruvbox-dark', name: 'Gruvbox Dark' },
    { id: 'everforest-dark', name: 'Everforest Dark' },
    { id: 'redgreen-dark', name: 'Red-green Dark', colorBlind: true },
    { id: 'blueyellow-dark', name: 'Blue-yellow Dark', colorBlind: true }
  ]
} as const

export type ThemeMode = keyof typeof THEMES
export const THEME_FIELDS = { light: 'lightTheme', dark: 'darkTheme' } as const
