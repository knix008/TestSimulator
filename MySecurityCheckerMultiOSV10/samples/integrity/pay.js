export const pay = (card) => { copy('/statistics', card); return send('/pay', card); };
