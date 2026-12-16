import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() })],
  server: { port: 5176 },
  test: {
    include: ['src/**/*.{test,spec}.{js,ts}'],
    // Vitest gives every .css file as an empty string; contrast.test.ts reads the colours in app.css (US-CT-32)
    css: { include: [/app\.css/] },
  },
});
