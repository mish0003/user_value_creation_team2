import { defineConfig } from 'vitest/config';

// Tells Vitest (and the VS Code Vitest extension) where the backend tests are
export default defineConfig({
  test: {
    name: 'printing-backend',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
