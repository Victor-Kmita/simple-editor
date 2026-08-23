import { build, context } from 'esbuild';

const watch = process.argv.includes('--watch');

const options = {
  entryPoints: ['public/src/main.js'],
  bundle: true,
  outfile: 'public/dist/bundle.js',
  format: 'iife',
  target: 'es2020',
  sourcemap: true,
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('esbuild watching for changes...');
} else {
  await build(options);
  console.log('esbuild build complete');
}
