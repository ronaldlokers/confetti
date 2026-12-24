/** The current time, moving on every minute, for "12 min ago". Only for what renders in the browser: the server's differs. */
export function useNow() {
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined
  onMounted(() => {
    timer = setInterval(() => (now.value = Date.now()), 60_000)
  })
  onBeforeUnmount(() => clearInterval(timer))
  return now
}
