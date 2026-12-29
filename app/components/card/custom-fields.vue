<script setup lang="ts">
import type { HTMLAttributes } from 'vue'

import type { CardDetailResponse } from '#shared/contracts/card'
import type { CustomFieldListResponse } from '#shared/contracts/custom-field'

const props = defineProps<{ card: CardDetailResponse, readOnly: boolean, hideManage: boolean, listClass: HTMLAttributes['class'] }>()
const headingId = useId()
const projectId = computed(() => props.card.project.id)
// Client only: the panel opens over the backlog, so an SSR payload would mismatch on hydration.
const { data } = useLazyFetch<CustomFieldListResponse>(() => `/api/v1/projects/${projectId.value}/custom-fields`, { server: false })
// Archived fields are not listed, even where the issue still holds a value.
const fields = computed(() => data.value?.items ?? [])
const values = computed(() => new Map((props.card.customFields ?? []).map(item => [item.id, item.value])))
// Empty fields wait behind one button. A field that held a value on this card stays listed, so clearing it keeps focus on it.
const showEmpty = ref(false)
const held = ref(new Set<string>())
watch(() => props.card.key, () => {
  showEmpty.value = false
  held.value = new Set()
})
watchEffect(() => values.value.forEach((_, id) => held.value.add(id)))
const listed = computed(() => fields.value.filter(field => showEmpty.value || values.value.has(field.id) || held.value.has(field.id)))
const emptyCount = computed(() => fields.value.filter(field => !values.value.has(field.id) && !held.value.has(field.id)).length)
</script>

<template>
  <section
    v-if="fields.length"
    :aria-labelledby="headingId"
    class="flex flex-col gap-y-2.5 md:gap-y-0"
    data-card-custom-fields
  >
    <div class="flex items-center justify-between border-t border-default pt-3.5 md:mt-0.5 md:mb-3">
      <h2
        :id="headingId"
        class="text-[13px] font-semibold text-highlighted"
      >
        {{ $t('cards.customFields.heading') }}
      </h2>
      <NuxtLink
        v-if="!hideManage"
        :to="`/projects/${projectId}/settings?tab=fields`"
        class="text-xs text-primary hover:underline"
      >
        {{ $t('cards.customFields.manage') }}
      </NuxtLink>
    </div>
    <dl
      v-if="listed.length"
      :class="listClass"
      :aria-labelledby="headingId"
    >
      <CardCustomField
        v-for="field in listed"
        :key="field.id"
        :card-key="card.key"
        :field="field"
        :value="values.get(field.id)"
        :read-only="readOnly"
      />
    </dl>
    <button
      v-if="emptyCount"
      type="button"
      class="inline-flex h-11 cursor-pointer items-center gap-1.5 self-start rounded-lg px-2 -ms-2 text-[13px] text-muted hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary md:mb-2 md:h-[30px]"
      :aria-expanded="showEmpty"
      data-show-empty-fields
      @click="showEmpty = !showEmpty"
    >
      <UIcon
        :name="showEmpty ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
        class="size-3.5"
        aria-hidden="true"
      />
      {{ showEmpty ? $t('cards.customFields.hideEmpty') : $t('cards.customFields.showEmpty', { count: emptyCount }, emptyCount) }}
    </button>
  </section>
</template>
