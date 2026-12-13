export default defineAppConfig({
  ui: {
    colors: {
      primary: 'confetti',
      neutral: 'ink'
    },
    button: {
      compoundVariants: [{
        color: 'primary',
        variant: 'solid',
        class: 'bg-(--cf-button) text-white hover:bg-(--cf-button)/85 active:bg-(--cf-button)/85 disabled:bg-(--cf-button) aria-disabled:bg-(--cf-button)'
      }]
    },
    // The design's kbd: 11px/1, 3px 5px padding, 1px border, raised background, no uppercase.
    kbd: {
      base: 'px-[5px] py-[3px] rounded-[4px] border border-default leading-none normal-case',
      variants: {
        variant: { onPrimary: 'border-transparent bg-white/15 text-white' },
        size: {
          sm: 'h-auto min-w-0 text-[11px]',
          md: 'h-auto min-w-0 text-[11px]',
          lg: 'h-auto min-w-0 text-xs'
        }
      },
      compoundVariants: [{
        color: 'neutral',
        variant: 'outline',
        class: 'ring-0 bg-accented text-muted'
      }]
    },
    dashboardNavbar: { slots: { root: 'bg-muted' } },
    // A menu item that cannot be used now reads as unavailable at a glance, not just slightly dimmer.
    dropdownMenu: { slots: { item: 'data-disabled:opacity-40' } },
    navigationMenu: {
      compoundVariants: [{
        color: 'primary',
        variant: 'pill',
        active: true,
        class: { link: 'text-highlighted before:bg-tint', linkLeadingIcon: 'text-highlighted group-data-[state=open]:text-highlighted' }
      }]
    }
  }
})
