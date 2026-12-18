import { inspectClientBundles } from './client-bundle-loader.ts'

for (const bundle of inspectClientBundles()) {
  console.log(`✓ ${bundle.id}: ${bundle.requires} requires resolve through the client module table`)
}
