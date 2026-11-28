import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'hongkong-backend',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
