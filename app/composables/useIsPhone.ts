/** Below the `md` breakpoint. False until mounted, so hydration renders what the server did. */
export function useIsPhone() {
  const phone = ref(false)
  onMounted(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const resize = () => {
      phone.value = media.matches
    }
    resize()
    media.addEventListener('change', resize)
    onBeforeUnmount(() => media.removeEventListener('change', resize))
  })
  return phone
}
