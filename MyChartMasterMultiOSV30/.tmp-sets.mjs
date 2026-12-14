import * as I from './src/domain/data/sheet-insert.js';
import * as Q from './src/domain/data/query.js';
console.log('SYM', Object.keys(I.SYMBOL_SETS).join(' '));
console.log('SPEC', I.SPECIAL_CHARS.map(x=>x[1]).join(' '));
console.log('EQ', Object.keys(I.EQUATIONS).join(' '));
console.log('STEP', Q.STEP_OPS.join(' '));
