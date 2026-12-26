<script lang="ts" setup>
import type { Form, FormSubmitEvent } from '@nuxt/ui'
import { z } from 'zod'

import { PROJECT_PREFIX_MAX_LENGTH, PROJECT_PREFIX_REGEX } from '~~/shared/constants/project'
import type { ProjectResponse } from '~~/shared/contracts/project'

const { t } = useI18n()
useSeoMeta({ title: () => t('navigation.newProject') })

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
    .max(PROJECT_PREFIX_MAX_LENGTH, t('projects.create.prefixTooLong', { max: PROJECT_PREFIX_MAX_LENGTH }))
    .regex(PROJECT_PREFIX_REGEX, t('projects.create.prefixInvalid'))
})

type Schema = z.output<typeof schema>

const state = reactive<Schema>({
  name: '',
  prefix: ''
})

// Shares the sidebar's cached list; it only feeds the "in use" hint and suggestion.
const { data: projects } = await useFetch<ProjectResponse[]>('/api/v1/projects', {
  key: 'sidebar-projects',
  default: () => []
})
const takenPrefixes = computed(() => projects.value.map(project => project.prefix))

// The prefix follows the name until the user types one; clearing it hands control back.
const prefixLocked = ref(false)
const suggestion = computed(() => suggestProjectPrefix(state.name, takenPrefixes.value))
watch(suggestion, (value) => {
  if (!prefixLocked.value) state.prefix = value
})

function editPrefix(value: string | number) {
  state.prefix = String(value)
  prefixLocked.value = state.prefix !== ''
  if (!prefixLocked.value) state.prefix = suggestion.value
}

function resetPrefix() {
  prefixLocked.value = false
  state.prefix = suggestion.value
}

const previewPrefix = computed(() => state.prefix.trim().toUpperCase() || 'KEY')

// The design's 13px buttons: 34px tall plus a 1px border.
const buttonClass = 'h-9 gap-1.5 px-3 text-[13px] font-medium'
const outlineClass = `${buttonClass} bg-elevated text-primary ring-default hover:bg-accented`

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

    await navigateTo(`/projects/${project.id}/backlog`)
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
    <div class="mx-auto flex w-full max-w-[560px] flex-col text-sm/normal gap-7 px-4 pt-8 pb-16 sm:px-6 sm:pt-14">
      <div class="flex flex-col gap-1.5">
        <h1 class="text-[28px]/9 font-semibold tracking-[-0.02em] text-highlighted">
          {{ $t('projects.create.title') }}
        </h1>
        <p class="text-muted">
          {{ $t('projects.create.description') }}
        </p>
      </div>

      <UForm
        ref="form"
        :schema="schema"
        :state="state"
        class="flex flex-col gap-[22px] rounded-2xl border border-default bg-elevated p-4 sm:p-6"
        @submit="createProject"
      >
        <UFormField
          :label="$t('projects.create.name')"
          name="name"
          :ui="{ label: 'text-[13px]/normal font-medium text-highlighted', container: 'mt-1.5' }"
        >
          <UInput
            v-model="state.name"
            autofocus
            autocomplete="off"
            class="w-full"
            :ui="{ base: 'h-11 rounded-[10px] px-3 text-[15px]' }"
          />
        </UFormField>

        <UFormField
          :label="$t('projects.create.prefix')"
          eager-validation
          name="prefix"
          :ui="{ label: 'text-[13px]/normal font-medium text-highlighted', container: 'mt-1.5 flex flex-col gap-1.5' }"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <UInput
              :model-value="state.prefix"
              autocapitalize="characters"
              autocomplete="off"
              aria-describedby="prefix-hint"
              :spellcheck="false"
              class="w-[120px]"
              :ui="{ base: 'h-11 rounded-[10px] px-3 text-[15px] font-semibold tracking-[0.08em] uppercase' }"
              @update:model-value="editPrefix"
            />
            <span
              class="flex items-center gap-1.5 text-xs/normal text-muted"
              data-prefix-source
            >
              {{ prefixLocked ? $t('projects.create.prefixManual') : $t('projects.create.prefixSuggested') }}
              <UButton
                v-if="prefixLocked"
                type="button"
                size="xs"
                color="neutral"
                variant="link"
                class="p-0 text-xs"
                @click="resetPrefix"
              >
                {{ $t('projects.create.prefixReset') }}
              </UButton>
            </span>
          </div>
          <span
            id="prefix-hint"
            class="flex items-center gap-1.5 text-xs/normal text-dimmed"
          >
            <UIcon
              name="i-tabler-lock"
              class="size-[13px] shrink-0"
              aria-hidden="true"
            />
            {{ $t('projects.create.prefixDescription') }}
          </span>
        </UFormField>

        <section
          :aria-label="$t('projects.create.previewTitle')"
          class="flex flex-col gap-3 rounded-xl bg-accented p-4"
        >
          <span class="text-[11px] font-semibold tracking-[0.06em] text-dimmed uppercase">
            {{ $t('projects.create.previewTitle') }}
          </span>
          <div
            class="flex flex-col gap-1.5"
            aria-live="polite"
            data-key-preview
          >
            <div class="flex h-[42px] items-center gap-3 rounded-lg border border-default bg-elevated px-3">
              <CardKey
                :card-key="`${previewPrefix}-1`"
                class="text-[13px]! font-semibold"
              />
              <span class="truncate text-muted">{{ $t('projects.create.previewFirst') }}</span>
            </div>
            <div class="flex h-[42px] items-center gap-3 rounded-lg border border-dashed border-default px-3">
              <CardKey
                :card-key="`${previewPrefix}-2`"
                class="text-[13px]! font-semibold"
              />
              <span class="text-dimmed">{{ $t('projects.create.previewMore') }}</span>
            </div>
          </div>
        </section>

        <UAlert
          v-if="error"
          color="error"
          :description="error"
          role="alert"
        />

        <div class="flex flex-wrap justify-end gap-2">
          <UButton
            to="/"
            color="neutral"
            variant="outline"
            :class="outlineClass"
          >
            {{ $t('projects.create.cancel') }}
          </UButton>
          <UButton
            type="submit"
            :loading="pending"
            class="h-[34px] gap-1.5 px-3 text-[13px] font-medium"
          >
            {{ $t('projects.create.submit') }}
          </UButton>
        </div>
      </UForm>

      <p
        v-if="projects.length"
        class="text-xs/normal text-dimmed"
      >
        {{ $t('projects.create.prefixesInUse', { prefixes: [...takenPrefixes].sort().join(', ') }) }}
      </p>
    </div>
  </AppPage>
</template>
