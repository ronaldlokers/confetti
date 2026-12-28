<script setup lang="ts">
// "Pick date and time…" of the snooze menu. Starts at 09:00 tomorrow.
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ snooze: [until: string], cancel: [] }>()
const { t } = useI18n()
const timeZone = useTimeZone()
const date = ref(toWallTime(new Date(Date.now() + 86_400_000).toISOString(), timeZone.value).date)
const time = ref('09:00')
const field = 'h-11 rounded-md border border-default bg-default px-2.5 text-base text-highlighted md:h-8 md:text-[13px]'
</script>

<template>
  <form
    class="flex flex-wrap items-center gap-2 px-4 pb-3"
    @submit.prevent="emit('snooze', toInstant(date, time, timeZone))"
    @keydown.esc.stop.prevent="emit('cancel')"
  >
    <input
      v-model="date"
      type="date"
      required
      :aria-label="t('cards.reminders.date')"
      :class="field"
    >
    <input
      v-model="time"
      type="time"
      required
      :aria-label="t('cards.reminders.time')"
      :class="field"
    >
    <UButton
      type="submit"
      :loading="busy"
    >
      {{ t('cards.reminders.snooze') }}
    </UButton>
    <UButton
      color="neutral"
      variant="ghost"
      @click="emit('cancel')"
    >
      {{ t('cards.reminders.cancel') }}
    </UButton>
  </form>
</template>
