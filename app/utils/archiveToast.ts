/** Shared by issue, epic and project archive notifications. */
export function archiveToast(label: string, onClick: () => void) {
  return {
    duration: 6000,
    color: 'primary' as const,
    icon: 'i-tabler-archive',
    orientation: 'horizontal' as const,
    progress: false,
    ui: { root: 'rounded-xl p-3.5 gap-2.5', icon: 'size-4', title: 'text-[13px] font-semibold' },
    actions: [{ label, icon: 'i-tabler-arrow-back-up', color: 'neutral' as const, variant: 'outline' as const, class: 'h-7', onClick }]
  }
}
