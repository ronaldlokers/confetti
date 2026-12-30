type PushState = 'unsupported' | 'install' | 'blocked' | 'off' | 'on'

// Some browsers drop the subscription when permission is taken away; this still tells which device in the list is this one.
const ENDPOINT_KEY = 'confetti-push-endpoint'
// Signing out does not wait longer than this for the server.
const SIGN_OUT_TIMEOUT = 2000

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

// An iPhone or iPad only offers push to the installed app. An iPad may call itself a Mac.
function needsInstall() {
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  return apple && !window.matchMedia('(display-mode: standalone)').matches
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration()
  return await registration?.pushManager.getSubscription() ?? undefined
}

/**
 * Stops notifications to this browser, so the next person to sign in here gets none of yours.
 * Never throws: signing out must not fail on it.
 */
export async function turnOffPush() {
  try {
    if (!supported()) return
    const subscription = await currentSubscription()
    if (!subscription) return
    try {
      const { devices } = await $fetch('/api/push', { timeout: SIGN_OUT_TIMEOUT })
      const device = devices.find(item => item.endpoint === subscription.endpoint)
      if (device) await $fetch(`/api/push/subscriptions/${device.id}`, { method: 'DELETE', timeout: SIGN_OUT_TIMEOUT })
    } finally {
      // The server drops a subscription the browser has ended, so this is enough when the request failed.
      await subscription.unsubscribe()
    }
  } catch (error) {
    console.warn('Could not turn off notifications', error)
  }
}

/** Notifications for this browser, and the list of everything that has them on. Browser only. */
export function usePush() {
  const { data, error, refresh } = useFetch('/api/push', { key: 'account-push', server: false })
  const browser = shallowRef<{ kind: 'unsupported' | 'install' | 'blocked' | 'ready', endpoint?: string }>()

  async function read() {
    if (needsInstall()) browser.value = { kind: 'install' }
    else if (!supported()) browser.value = { kind: 'unsupported' }
    else {
      const endpoint = (await currentSubscription())?.endpoint
      if (endpoint) localStorage.setItem(ENDPOINT_KEY, endpoint)
      browser.value = Notification.permission === 'denied'
        ? { kind: 'blocked', endpoint: endpoint ?? localStorage.getItem(ENDPOINT_KEY) ?? undefined }
        : { kind: 'ready', endpoint }
    }
  }
  onMounted(read)

  const device = computed(() => data.value?.devices.find(item => item.endpoint === browser.value?.endpoint))
  // Undefined until both the browser and the server have answered.
  const state = computed<PushState | undefined>(() => {
    if (!browser.value || !data.value) return
    if (browser.value.kind !== 'ready') return browser.value.kind
    return device.value ? 'on' : 'off'
  })

  async function turnOn() {
    try {
      if (await Notification.requestPermission() !== 'granted') return
      await navigator.serviceWorker.register('/sw.js')
      const registration = await navigator.serviceWorker.ready
      // One left over from another server key would make subscribing fail.
      await (await registration.pushManager.getSubscription())?.unsubscribe()
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: data.value!.publicKey })
      await $fetch('/api/push', { method: 'POST', body: subscription.toJSON() })
      await refresh()
    } finally {
      await read()
    }
  }

  async function turnOff() {
    try {
      if (device.value) {
        await $fetch(`/api/push/subscriptions/${device.value.id}`, { method: 'DELETE' }).catch((error) => {
          // Already removed, in another tab or on another device.
          if (error.statusCode !== 404) throw error
        })
      }
      await (await currentSubscription())?.unsubscribe()
    } finally {
      await refresh()
      await read()
    }
  }

  return { state, device, data, error, refresh, turnOn, turnOff }
}
