// This computer: temporary and home folder, kind, line ending.
import { info } from '../host.js';

export const tmpdir = () => info.tmpdir;
export const homedir = () => info.home;
export const platform = () => info.platform;
export const arch = () => info.arch;
export const EOL = info.platform === 'win32' ? '\r\n' : '\n';
export const cpus = () => Array.from({ length: navigator.hardwareConcurrency || 4 }, () => ({ model: 'cpu', speed: 0 }));
export const hostname = () => 'localhost';
export const type = () => ({ win32: 'Windows_NT', darwin: 'Darwin', linux: 'Linux' })[info.platform] ?? 'Linux';

export default { tmpdir, homedir, platform, arch, EOL, cpus, hostname, type };
