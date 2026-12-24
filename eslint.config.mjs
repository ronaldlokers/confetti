// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import betterTailwindcss from 'eslint-plugin-better-tailwindcss'
import { getDefaultAttributes } from 'eslint-plugin-better-tailwindcss/api/defaults'

export default withNuxt(
  betterTailwindcss.configs['correctness-error'],
  {
    files: ['**/*.ts'],
    ignores: ['test/helpers/page.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{
          name: '@nuxt/test-utils/e2e',
          importNames: ['createPage', 'waitForHydration'],
          message: 'Open pages with openPage() from ~~/test/helpers/page: it waits for hydration and for the API to be idle.'
        }]
      }]
    }
  },
  {
    files: ['**/*.e2e.spec.ts'],
    rules: {
      'no-restricted-syntax': ['error',
        {
          selector: 'CallExpression[callee.property.name="reload"][callee.object.name="page"]',
          message: 'Use reloadPage(page) from ~~/test/helpers/page: it waits for pending saves before reloading.'
        },
        {
          selector: 'CallExpression[callee.object.property.name="keyboard"][callee.property.name="type"]',
          message: 'Use locator.pressSequentially() or fill() on the target field: it focuses the field first. Keep keyboard.press for shortcuts.'
        }
      ]
    }
  },
  {
    files: ['**/*.unit.spec.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...[
        'ImportSpecifier[imported.name="createDatabase"]',
        'ImportDeclaration[source.value="pg"][importKind!="type"]',
        'MemberExpression[property.name="CONFETTI_DATABASE_URL"]:matches([object.name="env"], [object.property.name="env"])'
      ].map(selector => ({
        selector,
        message: 'Take the database from ~~/test/helpers/database: it belongs to this worker alone. inRollbackTransaction() leaves no rows, createScratchDatabase() gives an empty one.'
      }))]
    }
  },
  {
    settings: {
      'better-tailwindcss': {
        entryPoint: 'app/assets/css/main.css',
        attributes: [
          ...getDefaultAttributes(),
          ['^v-bind:ui$', [{ match: 'objectValues' }]]
        ]
      }
    }
  }
)
