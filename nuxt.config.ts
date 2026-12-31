import { fileURLToPath } from 'node:url'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({

  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@nuxtjs/i18n'
  ],

  // The app's useToast wraps Nuxt UI's: without a priority the module's own wins.
  imports: { imports: [{ name: 'useToast', from: '~/composables/useToast', priority: 10 }] },

  devtools: {
    enabled: true
  },

  app: {
    head: {
      // Here rather than in app.vue, so the error page has it too.
      htmlAttrs: { lang: 'en' },
      titleTemplate: '%s | Confetti'
    }
  },

  css: ['~/assets/css/main.css'],

  // The image sets NUXT_PUBLIC_VERSION from its release tag.
  runtimeConfig: {
    public: {
      version: 'dev'
    }
  },

  alias: {
    // The connector registry. The e2e build points this at test/connectors.
    '#connectors': fileURLToPath(new URL('./server/connectors', import.meta.url))
  },

  routeRules: {
    // Another site must not be able to show this page in a frame and trick someone into pressing Allow.
    '/oauth/**': { headers: { 'content-security-policy': 'frame-ancestors \'none\'' } }
  },

  compatibilityDate: '2026-06-30',

  nitro: {
    esbuild: {
      options: {
        target: 'es2020'
      }
    }
  },

  hooks: {
    'nitro:config'(config) {
      // Let Nuxt keep rendering errors for pages and non-versioned routes.
      const handlers = config.errorHandler ?? []
      config.errorHandler = [fileURLToPath(new URL('./server/api-error-handler.ts', import.meta.url)), ...[handlers].flat()]
    }
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  i18n: {
    defaultLocale: 'en',
    locales: [{ code: 'en', language: 'en', file: 'en.json' }]
  },

  icon: {
    clientBundle: {
      icons: [
        'tabler:circle-dashed', 'tabler:circle-dot', 'tabler:bolt', 'tabler:square-rounded-check', 'tabler:bookmark', 'tabler:bug', 'tabler:check',
        'tabler:minus', 'tabler:chevrons-down', 'tabler:chevron-down', 'tabler:chevron-up', 'tabler:chevrons-up'
      ]
    }
  }
})
