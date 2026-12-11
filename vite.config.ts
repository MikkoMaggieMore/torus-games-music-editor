import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  // Relative base so the built app works from any folder or static host.
  base: './',
  plugins: [vue()],
})
