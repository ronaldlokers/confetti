<script setup lang="ts">
const shell = useShell()
</script>

<template>
  <nav
    :aria-label="$t('navigation.main')"
    class="flex w-[76px] flex-none flex-col gap-px overflow-y-auto border-e border-default bg-muted px-1.5 py-2 max-lg:w-full max-lg:flex-row max-lg:gap-0.5 max-lg:border-e-0 max-lg:border-t max-lg:pt-[5px] max-lg:pb-[max(10px,env(safe-area-inset-bottom))]"
  >
    <template
      v-for="item in shell.rail"
      :key="item.key"
    >
      <span
        v-if="item.key === 'settings'"
        class="mx-2.5 my-[7px] h-px flex-none bg-(--ui-border) max-lg:hidden"
        aria-hidden="true"
      />
      <NuxtLink
        :to="item.to"
        :aria-current="item.active ? 'page' : undefined"
        class="group flex flex-col items-center gap-[3px] rounded-[9px] px-0.5 pt-[7px] pb-1.5 text-[11px]/4 font-medium text-muted hover:text-highlighted aria-[current=page]:bg-tint aria-[current=page]:font-bold aria-[current=page]:text-highlighted max-lg:min-h-12 max-lg:flex-1 max-lg:justify-center"
      >
        <UIcon
          :name="item.icon!"
          class="size-5 group-aria-[current=page]:text-primary"
          aria-hidden="true"
        />
        {{ item.label }}
      </NuxtLink>
    </template>
  </nav>
</template>
