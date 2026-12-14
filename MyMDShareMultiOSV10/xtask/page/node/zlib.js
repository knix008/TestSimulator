// zlib streams (PNG picture data) unpacked and packed by xtask.
import { fromBase64, hostSync, toBase64 } from '../host.js';
import { Buffer } from './buffer.js';

const call = (op, data) => Buffer.wrap(fromBase64(hostSync('zlib', { op, b64: toBase64(data) }).b64));

export const inflateSync = (data) => call('inflate', data);
export const deflateSync = (data) => call('deflate', typeof data === 'string' ? Buffer.from(data) : data);

export default { inflateSync, deflateSync };
