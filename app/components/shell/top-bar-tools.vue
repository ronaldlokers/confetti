<script setup lang="ts">
const shell = useShell()
const route = useRoute()
</script>

<template>
  <div class="flex flex-none items-center gap-1.5 max-lg:order-2">
    <UButton
      color="neutral"
      variant="ghost"
      icon="i-tabler-search"
      :aria-label="$t('navigation.search')"
      class="tap-target h-9 gap-[7px] px-2"
      @click="shell.openSearch()"
    >
      <UKbd
        v-for="kbd in shell.searchKbds"
        :key="kbd"
        :value="kbd"
        class="max-lg:hidden"
        aria-hidden="true"
      />
    </UButton>
    <UButton
      to="/today"
      color="neutral"
      variant="ghost"
      square
      icon="i-tabler-calendar-event"
      class="tap-target relative size-9 justify-center"
      :class="route.path === '/today' && 'bg-accented text-highlighted'"
      :aria-label="shell.dueReminders ? $t('today.titleDue', { count: shell.dueReminders }) : $t('today.title')"
      :title="$t('today.title')"
    >
      <span
        v-if="shell.dueReminders"
        class="absolute -top-1.5 -right-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-(--ui-bg-muted) bg-button px-[3px] text-[11px]/none font-bold text-on-button"
        aria-hidden="true"
      >{{ shell.dueReminders > 99 ? '99+' : shell.dueReminders }}</span>
    </UButton>
    <NotificationsBell />
    <UDropdownMenu
      :items="shell.userMenu"
      :content="{ align: 'end' }"
      :ui="{ content: 'w-55' }"
    >
      <UButton
        color="neutral"
        variant="ghost"
        square
        class="tap-target size-9 justify-center"
        :aria-label="$t('navigation.accountMenu', { name: shell.userName })"
        data-account-menu
      >
        <!-- Drawn by CSS, so the initials are not text the button's name would have to contain. -->
        <span
          aria-hidden="true"
          class="grid size-7 place-items-center rounded-full text-[11px] font-bold text-on-solid [background:var(--avatar-2)] before:content-[attr(data-initials)]"
          :data-initials="shell.initials"
        />
      </UButton>
    </UDropdownMenu>
  </div>
</template>
