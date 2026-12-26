<script setup lang="ts">
/** The permission to create projects, for an API token or a connected app. */
const model = defineModel<boolean>({ required: true })
const { t } = useI18n()
const id = useId()
</script>

<template>
  <div class="rounded-lg border border-default px-3 py-2">
    <label class="flex min-h-7 cursor-pointer items-center gap-2 text-[13px]">
      <input
        v-model="model"
        type="checkbox"
        class="size-4 accent-primary"
        :aria-describedby="id"
      >
      {{ t('account.createProjects') }}
    </label>
    <p
      :id="id"
      class="ps-6 text-xs text-muted"
    >
      {{ t('account.createProjectsHint') }}
    </p>
  </div>
</template>
