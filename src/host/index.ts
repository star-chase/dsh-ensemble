/**
 * TypeScript sketch of the host plugin. The loadable entry is ../lib/index.js
 * (plain ESM). Do not point package.json exports at this file — DSH 0.2.2-rc.5
 * loads the package export as JavaScript.
 */
export { name, inject, Config, apply } from '../../lib/index.js'
