<template>
  <span
    class="inline-flex h-7 items-center gap-1.5 rounded-full border border-default px-2.5 text-xs font-medium whitespace-nowrap text-muted"
    :title="$t('projects.roles.label', { role: $t('projects.roles.viewer') })"
    data-viewer-tag
  >
    <UIcon
      name="i-tabler-eye"
      class="size-3.5"
      aria-hidden="true"
    />
    {{ $t('projects.roles.viewer') }}
  </span>
</template>
