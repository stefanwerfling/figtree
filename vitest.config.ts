import {defineConfig} from 'vitest/config';

export default defineConfig({
    // Legacy decorators + metadata like tsconfig.json (TypeORM entities). Vite reads
    // the tsconfig per file, but tests/ is excluded there, so Oxc would fall back
    // to TC39 decorators for decorators declared in test files.
    oxc: {
        decorator: {
            legacy: true,
            emitDecoratorMetadata: true
        }
    },
    test: {
        environment: 'node',
        include: ['tests/**/*.test.ts'],
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            exclude: ['src/Example/**', 'src/Cli/**']
        }
    }
});