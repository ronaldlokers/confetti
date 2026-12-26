<template>
  <!-- Marks a connected service, such as a code host, wherever its name shows. -->
  <UBadge
    color="neutral"
    variant="subtle"
    size="sm"
    icon="i-tabler-plug"
    data-app-badge
  >
    {{ $t('connectors.mark') }}
  </UBadge>
</template>
