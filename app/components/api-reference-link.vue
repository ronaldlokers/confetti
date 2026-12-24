<script setup lang="ts">
// A dialog that shows a secret once opens the reference in a new tab, so the secret stays on screen.
defineProps<{ newTab?: boolean }>()
</script>

<template>
  <i18n-t
    keypath="apiReference.see"
    scope="global"
    tag="span"
  >
    <template #link>
      <NuxtLink
        to="/docs/api"
        :target="newTab ? '_blank' : undefined"
        class="text-primary underline underline-offset-2 hover:text-highlighted"
      >{{ $t('apiReference.title') }}<span
        v-if="newTab"
        class="sr-only"
      > {{ $t('apiReference.newTab') }}</span></NuxtLink>
    </template>
  </i18n-t>
</template>
