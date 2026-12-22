<script setup lang="ts">
import type { HTMLAttributes } from 'vue'

import type { CardDetailResponse } from '#shared/contracts/card'
import type { CustomFieldListResponse } from '#shared/contracts/custom-field'

const props = defineProps<{ card: CardDetailResponse, readOnly: boolean, projectArchived: boolean, listClass: HTMLAttributes['class'] }>()
const headingId = useId()
const projectId = computed(() => props.card.project.id)
// Client only: the panel opens over the backlog, so an SSR payload would mismatch on hydration.
const { data } = useLazyFetch<CustomFieldListResponse>(() => `/api/v1/projects/${projectId.value}/custom-fields`, { server: false })
// Archived fields are not listed, even where the issue still holds a value.
const fields = computed(() => data.value?.items ?? [])
const values = computed(() => new Map((props.card.customFields ?? []).map(item => [item.id, item.value])))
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
        v-if="!projectArchived"
        :to="`/projects/${projectId}/settings?tab=fields`"
        class="text-xs text-primary hover:underline"
      >
        {{ $t('cards.customFields.manage') }}
      </NuxtLink>
    </div>
    <dl
      :class="listClass"
      :aria-labelledby="headingId"
    >
      <CardCustomField
        v-for="field in fields"
        :key="field.id"
        :card-key="card.key"
        :field="field"
        :value="values.get(field.id)"
        :read-only="readOnly"
      />
    </dl>
  </section>
</template>
