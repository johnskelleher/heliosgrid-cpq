import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node26',
  platform: 'node',
  bundle: true,
  clean: true,
  noExternal: ['@helios/engine'],
  external: ['exceljs', 'pdf-lib', 'undici', '@modelcontextprotocol/sdk'],
  banner: {
    js: "import { createRequire as __cr } from 'node:module';",
  },
});
