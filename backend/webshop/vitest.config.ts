import { defineConfig } from 'vitest/config';

// Tells Vitest (and the VS Code Vitest extension) where the backend tests are
export default defineConfig({
  test: {
    name: 'webshop-backend',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The tests sign and check real JWTs; this secret is only used by the tests
    env: { JWT_SECRET: 'test-secret' },
  },
});
