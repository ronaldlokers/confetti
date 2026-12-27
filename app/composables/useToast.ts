import { useToast as useNuxtToast } from '@nuxt/ui/composables/useToast'

const ICONS: Partial<Record<string, string>> = {
  success: 'i-tabler-circle-check',
  warning: 'i-tabler-alert-triangle',
  error: 'i-tabler-alert-circle'
}

/** Nuxt UI's toasts, with an icon per outcome so it does not rest on colour alone. */
export function useToast() {
  const toast = useNuxtToast()
  const add: typeof toast.add = options => toast.add({ icon: ICONS[options.color ?? ''], ...options })
  return { ...toast, add }
}
