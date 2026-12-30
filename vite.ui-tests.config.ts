import { defineConfig, mergeConfig, type Plugin } from 'vite';
import base from './vite.config.ts';
import { devPorts } from './server/dev-ports.ts';

// The page the UI tests open (playwright.config.ts): built once per run, so a test loads a dozen
// files instead of the dev server's hundreds of modules. The app's own build (vite.config.ts)
// knows nothing of this file.

// React's development build, as on the dev server: specs read its warnings (invalid nesting in
// bubble-markdown, repeated keys in live-reply), and the production build never gives them.
process.env.NODE_ENV = 'development';

/** Modules specs import by their source path, to reach the instance the page itself uses. */
const MODULES = ['src/lib/frame-clock', 'src/lib/pendingSends'];

const testPage: Plugin = {
  name: 'agent-office-ui-test-page',
  configResolved(config) {
    // Without them those specs would pass whatever the app does.
    if (config.isProduction) throw new Error('The UI test page needs React’s development build');
  },
  configurePreviewServer(server) {
    server.middlewares.use((req, _res, next) => {
      const name = MODULES.find((m) => req.url === `/${m}.ts`);
      if (name) req.url = `/${name}.js`;
      next();
    });
  },
};

export default mergeConfig(
  base,
  defineConfig({
    plugins: [testPage],
    preview: { port: devPorts().ui },
    build: {
      outDir: '.local/ui-tests/site',
      emptyOutDir: true,
      // Smaller to parse on every load, with the names a failure's stack shows kept.
      minify: 'oxc',
      cssMinify: true,
      chunkSizeWarningLimit: 5000,
      reportCompressedSize: false,
      rolldownOptions: {
        input: Object.fromEntries(MODULES.map((m) => [m, `${m}.ts`])),
        preserveEntrySignatures: 'exports-only',
        output: {
          minify: { compress: false, mangle: false, codegen: true },
          entryFileNames: (chunk) =>
            MODULES.includes(chunk.name) ? '[name].js' : 'assets/[name]-[hash].js',
        },
      },
    },
  }),
);
