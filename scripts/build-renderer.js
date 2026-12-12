'use strict';

const fs = require('node:fs');
const esbuild = require('esbuild');
const path = require('node:path');

const vendor = path.resolve(__dirname, '../renderer/vendor');
const katex = path.resolve(__dirname, '../node_modules/katex');
fs.mkdirSync(vendor, { recursive: true });
fs.copyFileSync(path.join(katex, 'dist/katex.min.js'), path.join(vendor, 'katex.min.js'));
fs.copyFileSync(path.join(katex, 'LICENSE'), path.join(vendor, 'katex.LICENSE'));

// Toast UI 3.2.2 disconnects ResizeObserver on teardown, but its throttle has
// an uncancelled trailing call. A hidden tab also has no useful toolbar width.
// Apply this small guard only to the input in memory. Keep npm ci reproducible.
const toolbarLifecycle = {
  name: 'toast-ui-toolbar-lifecycle',
  setup(build) {
    build.onLoad({ filter: /@toast-ui[\\/]editor[\\/]dist[\\/]esm[\\/]index\.js$/ }, ({ path }) => {
      const source = fs.readFileSync(path, 'utf8');
      const start = 'this.handleResize = throttle_1(function () {';
      if (source.split(start).length !== 2) {
        throw new Error('Review the Toast UI toolbar resize workaround for this version');
      }
      return {
        contents: source.replace(start, start +
          '\n            if (!_this.refs.el || !_this.refs.el.isConnected || !_this.refs.el.clientWidth) return;'),
        loader: 'js'
      };
    });
  }
};
esbuild.build({
  entryPoints: ['build-bundle.js'],
  bundle: true, minify: true, platform: 'browser',
  outfile: 'renderer/tui-editor/editor-bundle.js',
  plugins: [toolbarLifecycle]
}).catch(() => { process.exitCode = 1; });
