<script setup lang="ts">
import { ApiReference } from '@scalar/api-reference'
import '@scalar/api-reference/style.css'

const mode = useColorMode()

const configuration = computed(() => ({
  url: '/api/v1/openapi.json',
  // Everything that would send requests, and with them API tokens, to another host stays off.
  proxyUrl: '',
  telemetry: false,
  agent: { disabled: true },
  mcp: { disabled: true },
  withDefaultFonts: false,
  hideOpenInAiLinks: true,
  hideClientButton: true,
  showDeveloperTools: 'never' as const,
  // A token typed into "Test Request" is gone after a reload.
  persistAuth: false,
  theme: 'none' as const,
  hideDarkModeToggle: true,
  forceDarkModeState: mode.value === 'dark' ? 'dark' as const : 'light' as const,
  authentication: { preferredSecurityScheme: 'token' },
  // The page header has the download link.
  documentDownloadType: 'none' as const
}))

// Scalar 1.89 gives its comboboxes a state only while they are open, and takes the role off its info buttons.
// Both fail WCAG 4.1.2. The accessibility test of this page fails when an update needs other repairs.
function repairRoles() {
  for (const button of document.querySelectorAll('button[role="none"]')) button.removeAttribute('role')
  for (const combobox of document.querySelectorAll('[role="combobox"]:not([aria-expanded]), [data-repaired]')) {
    const list = combobox.getAttribute('aria-controls')
    const expanded = String(!!list && !!document.getElementById(list))
    combobox.setAttribute('data-repaired', '')
    if (combobox.getAttribute('aria-expanded') !== expanded) combobox.setAttribute('aria-expanded', expanded)
  }
}
const observer = new MutationObserver(repairRoles)
// The dialogs open outside this component, so watch the whole page.
onMounted(() => observer.observe(document.body, {
  childList: true,
  subtree: true,
  attributeFilter: ['aria-expanded', 'aria-controls', 'role']
}))
onBeforeUnmount(() => observer.disconnect())
</script>

<template>
  <ApiReference :configuration="configuration" />
</template>

<style>
/* Doubled, so these win over the renderer's own .light-mode and .dark-mode whatever the order of the stylesheets. */
.scalar-app.scalar-app,
.light-mode.light-mode,
.dark-mode.dark-mode {
  --scalar-custom-header-height: var(--ui-header-height);
  --scalar-font: var(--font-sans);
  --scalar-background-1: var(--ui-bg);
  --scalar-background-2: var(--ui-bg-elevated);
  --scalar-background-3: var(--ui-bg-accented);
  --scalar-background-accent: var(--cf-tint);
  --scalar-border-color: var(--ui-border);
  --scalar-color-1: var(--ui-text);
  --scalar-color-2: var(--ui-text-muted);
  --scalar-color-3: var(--ui-text-dimmed);
  --scalar-color-accent: var(--ui-primary);
  --scalar-color-green: var(--ui-success);
  --scalar-color-blue: var(--cf-progress);
  --scalar-color-yellow: var(--ui-warning);
  --scalar-color-orange: var(--ui-warning);
  --scalar-color-red: var(--ui-error);
  --scalar-color-purple: var(--ui-primary);
  --scalar-button-1: var(--cf-button);
  --scalar-button-1-hover: var(--cf-button-hover);
  --scalar-button-1-color: var(--cf-on-button);
  --scalar-sidebar-background-1: var(--ui-bg-muted);
  --scalar-sidebar-search-color: var(--ui-text-dimmed);
}

/* Scalar lightens the theme colours for code, below 4.5:1 in light mode. */
.scalar-app.scalar-app .hljs {
  --scalar-code-keyword: var(--ui-primary);
  --scalar-code-number: var(--ui-warning);
  --scalar-code-string: var(--cf-progress);
  --scalar-code-property: var(--ui-success);
}

/* Wrapped, because a block that scrolls sideways cannot be reached with the keyboard here. */
.scalar-app.scalar-app .markdown pre code,
.scalar-app.scalar-app .markdown pre code span {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
