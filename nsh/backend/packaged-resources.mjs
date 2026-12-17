import { existsSync } from 'node:fs';
import { applicationPath } from '../../runtime/node/application-paths.mjs';

const resources = applicationPath('resources');

/** The packaged app's prebuilt native helpers (`scripts/package.mjs`), as Electron's
 * `process.resourcesPath`; `undefined` in a checkout, where the server builds what it needs. */
export const packagedResources = existsSync(resources) ? resources : undefined;
