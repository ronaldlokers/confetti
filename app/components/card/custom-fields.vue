<script setup lang="ts">
import type { CardDetailResponse } from '#shared/contracts/card'
import type { CustomFieldListResponse } from '#shared/contracts/custom-field'

const props = defineProps<{ card: CardDetailResponse, readOnly: boolean, projectArchived: boolean }>()
const projectId = computed(() => props.card.project.id)
// Client only: the panel opens over the backlog, so an SSR payload would mismatch on hydration.
const { data } = useLazyFetch<CustomFieldListResponse>(() => `/api/v1/projects/${projectId.value}/custom-fields`, { server: false })
// Archived fields are not listed, even where the issue still holds a value.
const fields = computed(() => data.value?.items ?? [])
const values = computed(() => new Map((props.card.customFields ?? []).map(item => [item.id, item.value])))
</script>

<template>
  <div
    v-if="fields.length"
    class="contents"
    data-card-custom-fields
  >
    <div class="col-span-full flex items-center justify-between border-t border-default pt-3.5 md:mt-0.5 md:mb-3">
      <h2 class="text-[13px] font-semibold text-highlighted">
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
    <CardCustomField
      v-for="field in fields"
      :key="field.id"
      :card-key="card.key"
      :field="field"
      :value="values.get(field.id)"
      :read-only="readOnly"
    />
  </div>
</template>
