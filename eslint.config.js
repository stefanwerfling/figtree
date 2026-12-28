import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import preferArrow from 'eslint-plugin-prefer-arrow';
import globals from 'globals';

/**
 * eslint-plugin-prefer-arrow (1.2.3, unmaintained) still calls
 * context.getSourceCode(), which ESLint 10 removed — map it to
 * context.sourceCode.
 * @param {object} plugin
 * @return {object}
 */
const withSourceCodeShim = (plugin) => ({
    ...plugin,
    rules: Object.fromEntries(Object.entries(plugin.rules).map(([name, rule]) => [name, {
        ...rule,
        create: (context) => rule.create(Object.create(context, {
            getSourceCode: {value: () => context.sourceCode}
        }))
    }]))
});

export default [
    {
        ignores: ['dist/**', 'examples/**', 'bench/**']
    },
    {
        files: ['**/*.ts'],
        languageOptions: {
            parser: tsParser,
            sourceType: 'module',
            globals: {
                ...globals.amd,
                ...globals.es2015,
                ...globals.node,
                NodeJS: 'readonly',
                BufferEncoding: 'readonly',
                NonSharedBuffer: 'readonly'
            }
        },
        plugins: {
            '@stylistic': stylistic,
            '@typescript-eslint': tsPlugin,
            'prefer-arrow': withSourceCodeShim(preferArrow)
        },
        rules: {
            ...js.configs.all.rules,

            // typescript-eslint
            '@typescript-eslint/adjacent-overload-signatures': 'error',
            '@typescript-eslint/array-type': 'error',
            '@typescript-eslint/consistent-type-assertions': 'error',
            '@typescript-eslint/explicit-function-return-type': 'error',
            '@typescript-eslint/explicit-member-accessibility': 'error',
            '@typescript-eslint/no-empty-function': 'error',
            '@typescript-eslint/no-empty-interface': 'error',
            '@typescript-eslint/no-empty-object-type': 'error',
            '@typescript-eslint/no-misused-new': 'error',
            '@typescript-eslint/no-namespace': 'error',
            '@typescript-eslint/no-parameter-properties': 'off',
            '@typescript-eslint/no-redeclare': [
                'error',
                {
                    ignoreDeclarationMerge: true
                }
            ],
            '@typescript-eslint/no-shadow': 'error',
            '@typescript-eslint/no-unsafe-function-type': 'error',
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    args: 'after-used',
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                    ignoreRestSiblings: false,
                    vars: 'all'
                }
            ],
            '@typescript-eslint/no-use-before-define': 'error',
            '@typescript-eslint/no-useless-constructor': 'error',
            '@typescript-eslint/no-var-requires': 'error',
            '@typescript-eslint/no-wrapper-object-types': 'error',
            '@typescript-eslint/prefer-for-of': 'error',
            '@typescript-eslint/prefer-function-type': 'error',
            '@typescript-eslint/prefer-namespace-keyword': 'error',
            '@typescript-eslint/unified-signatures': 'error',

            // stylistic (formerly @stylistic/eslint-plugin-ts)
            '@stylistic/member-delimiter-style': [
                'error',
                {
                    multiline: {
                        delimiter: 'semi',
                        requireLast: true
                    },
                    singleline: {
                        delimiter: 'semi',
                        requireLast: true
                    }
                }
            ],
            '@stylistic/no-extra-parens': [
                'error',
                'all',
                {
                    nestedBinaryExpressions: false
                }
            ],
            '@stylistic/semi': [
                'error',
                'always'
            ],
            '@stylistic/type-annotation-spacing': 'error',

            // plugins
            'prefer-arrow/prefer-arrow-functions': 'error',

            // core (the formatting rules are deprecated in ESLint 10 but still work)
            'arrow-body-style': 'off',
            'array-bracket-newline': [
                'error',
                'consistent'
            ],
            'array-element-newline': 'off',
            'camelcase': 'off',
            'capitalized-comments': 'off',
            'class-methods-use-this': 'off',
            'complexity': 'off',
            'default-case': 'off',
            'dot-location': [
                'error',
                'property'
            ],
            'eol-last': [
                'error',
                'never'
            ],
            'function-call-argument-newline': 'off',
            'function-paren-newline': [
                'error',
                'consistent'
            ],
            'generator-star-spacing': [
                'error',
                {
                    before: false,
                    after: true
                }
            ],
            'global-require': 'off',
            'id-length': 'off',
            'indent': [
                'error',
                4,
                {
                    MemberExpression: 0,
                    SwitchCase: 1
                }
            ],
            'init-declarations': 'off',
            'lines-between-class-members': 'off',
            'max-depth': 'off',
            'max-len': 'off',
            'max-lines': 'off',
            'max-lines-per-function': 'off',
            'max-params': 'off',
            'max-statements': 'off',
            'multiline-ternary': 'off',
            'new-cap': 'off',
            'newline-per-chained-call': 'off',
            'no-alert': 'off',
            'no-console': 'off',
            'no-continue': 'off',
            'no-dupe-class-members': 'off',
            'no-empty-function': 'off',
            'no-extra-parens': 'off',
            'no-implicit-coercion': 'error',
            'no-invalid-this': 'off',
            'no-magic-numbers': 'off',
            'no-mixed-operators': 'error',
            'no-multiple-empty-lines': [
                'error',
                {
                    max: 1,
                    maxBOF: 0,
                    maxEOF: 0
                }
            ],
            'no-param-reassign': 'error',
            'no-plusplus': 'off',
            'no-process-exit': 'off',
            'no-redeclare': 'off',
            'no-shadow': 'off',
            'no-sync': 'off',
            'no-ternary': 'off',
            'no-undefined': 'off',
            'no-underscore-dangle': 'off',
            'no-unused-vars': 'off',
            'no-use-before-define': 'off',
            'no-useless-constructor': 'off',
            'no-warning-comments': 'warn',
            'object-curly-newline': [
                'error',
                {
                    consistent: true
                }
            ],
            'object-shorthand': [
                'error',
                'never'
            ],
            'one-var': [
                'error',
                'never'
            ],
            'operator-linebreak': 'off',
            'padded-blocks': [
                'error',
                {
                    classes: 'always'
                }
            ],
            'prefer-const': 'error',
            'prefer-destructuring': 'off',
            'prefer-named-capture-group': 'off',
            'prefer-object-spread': 'warn',
            'prefer-promise-reject-errors': 'error',
            'prefer-template': 'error',
            'quote-props': [
                'error',
                'consistent-as-needed'
            ],
            'quotes': [
                'error',
                'single'
            ],
            'require-await': 'off',
            'sort-imports': 'off',
            'sort-keys': 'off',
            'space-before-function-paren': [
                'error',
                'never'
            ]
        }
    }
];