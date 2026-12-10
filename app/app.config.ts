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
    dashboardNavbar: { slots: { root: 'bg-muted' } },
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
