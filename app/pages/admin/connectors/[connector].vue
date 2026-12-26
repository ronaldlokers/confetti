<script setup lang="ts">
const { t } = useI18n()
const route = useRoute()
const connectors = await useConnectors('admin')
const connector = connectors.value.find(item => item.id === route.params.connector)
if (!connector) throw createError({ statusCode: 404, statusMessage: 'Connector not found' })
useSeoMeta({ title: `${connector.name} · ${t('admin.title')}` })
</script>

<template>
  <ConnectorsConnectorPage
    :connector="connector"
    :base-url="`/api/v1/admin/connectors/${connector.id}`"
  />
</template>
