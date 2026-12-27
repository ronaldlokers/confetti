export default defineAppConfig({
  ui: {
    button: {
      compoundVariants: [{
        color: 'primary',
        variant: 'solid',
        class: 'bg-button text-on-button hover:bg-button-hover active:bg-button-active disabled:bg-button aria-disabled:bg-button'
      }, {
        color: 'neutral',
        variant: 'outline',
        class: 'bg-elevated enabled:hover:bg-tint enabled:hover:ring-primary'
      }]
    },
    // The design's kbd: 11px/1, 3px 5px padding, 1px border, raised background, no uppercase.
    kbd: {
      base: 'px-[5px] py-[3px] rounded-[4px] border border-default leading-none normal-case',
      variants: {
        variant: { onPrimary: 'border-transparent bg-keycap text-keycap-label' },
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
    switch: { slots: { base: 'data-[state=unchecked]:bg-(--cf-switch-off)' } },
    dashboardNavbar: { slots: { root: 'bg-muted' } },
    // A menu item that cannot be used now reads as unavailable at a glance, not just slightly dimmer.
    dropdownMenu: { slots: { item: 'data-disabled:opacity-40' } },
    navigationMenu: {
      compoundVariants: [{
        color: 'primary',
        variant: 'pill',
        active: true,
        class: { link: 'font-bold text-highlighted before:bg-tint', linkLeadingIcon: 'text-primary group-data-[state=open]:text-primary' }
      }]
    }
  }
})
