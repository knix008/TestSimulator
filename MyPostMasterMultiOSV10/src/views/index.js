// Which view draws which kind of tab.
import { mountRequest } from './request.js';
import { mountRealtime } from './realtime.js';
import { mountCollection } from './collection.js';
import { mountEnvironment } from './environment.js';
import { mountRunner } from './runner.js';
import { mountExample } from './example.js';
import { mountMock } from './mock.js';
import { mountMonitor } from './monitor.js';
import { mountApi } from './api.js';
import { mountFlow } from './flow.js';
import { mountCapture } from './capture.js';
import { mountDocs } from './docs.js';
import { mountText } from './text.js';
import { protocolOf } from '../workspace/model.js';

export const TAB_VIEWS = {
  request: mountRequest,
  realtime: mountRealtime,
  collection: (host, tab, app) => mountCollection(host, tab, app, 'collection'),
  folder: (host, tab, app) => mountCollection(host, tab, app, 'folder'),
  environment: mountEnvironment,
  runner: mountRunner,
  example: mountExample,
  mock: mountMock,
  monitor: mountMonitor,
  api: mountApi,
  flow: mountFlow,
  capture: mountCapture,
  docs: mountDocs,
  text: mountText,
};

/** HTTP and GraphQL requests use the request view; the other protocols the real-time view. */
export const tabKindOf = (item) => (['http', 'graphql'].includes(protocolOf(item)) ? 'request' : 'realtime');
