<script lang="ts" setup>
import type { Form, FormSubmitEvent } from '@nuxt/ui'
import { z } from 'zod'

import { PROJECT_PREFIX_REGEX } from '~~/shared/constants/project'
import type { ProjectResponse } from '~~/shared/contracts/project'

const { t } = useI18n()

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, t('projects.create.nameRequired'))
    .max(100, t('projects.create.nameTooLong')),
  prefix: z
    .string()
    .trim()
    .toUpperCase()
    .max(10, t('projects.create.prefixTooLong'))
    .regex(PROJECT_PREFIX_REGEX, t('projects.create.prefixInvalid'))
})

type Schema = z.output<typeof schema>

const state = reactive<Schema>({
  name: '',
  prefix: ''
})

const form = useTemplateRef<Form<typeof schema>>('form')
const pending = ref(false)
const error = ref('')

async function createProject(event: FormSubmitEvent<Schema>) {
  pending.value = true
  error.value = ''
  form.value?.clear('prefix')

  try {
    const project = await $fetch<ProjectResponse>('/api/v1/projects', {
      method: 'POST',
      body: event.data
    })

    await navigateTo(`/projects/${project.id}`)
  } catch (cause) {
    const isPrefixConflict = typeof cause === 'object'
      && cause !== null
      && 'statusCode' in cause
      && cause.statusCode === 409

    if (isPrefixConflict) {
      form.value?.setErrors([
        {
          name: 'prefix',
          message: t('projects.create.prefixConflict')
        }
      ], 'prefix')
    } else {
      error.value = t('projects.create.error')
    }
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <AppPage :breadcrumb="[{ label: $t('projects.list.title'), to: '/' }, { label: $t('navigation.newProject') }]">
    <UContainer class="max-w-md py-16">
      <UCard>
        <template #header>
          <div>
            <h1 class="text-2xl font-semibold">
              {{ $t('projects.create.title') }}
            </h1>
            <p class="mt-1 text-sm text-muted">
              {{ $t('projects.create.description') }}
            </p>
          </div>
        </template>

        <UForm
          ref="form"
          :schema="schema"
          :state="state"
          class="space-y-4"
          @submit="createProject"
        >
          <UFormField
            :label="$t('projects.create.name')"
            name="name"
          >
            <UInput
              v-model="state.name"
              autofocus
              class="w-full"
            />
          </UFormField>

          <UFormField
            :label="$t('projects.create.prefix')"
            :description="$t('projects.create.prefixDescription')"
            eager-validation
            name="prefix"
          >
            <UInput
              v-model="state.prefix"
              autocapitalize="characters"
              :spellcheck="false"
              class="w-full uppercase"
            />
          </UFormField>

          <UAlert
            v-if="error"
            color="error"
            :description="error"
            role="alert"
          />

          <UButton
            type="submit"
            block
            :loading="pending"
          >
            {{ $t('projects.create.submit') }}
          </UButton>
        </UForm>
      </UCard>
    </UContainer>
  </AppPage>
</template>
