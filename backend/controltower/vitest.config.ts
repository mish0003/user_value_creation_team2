import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'controltower-backend',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
