import test from 'node:test';
import assert from 'node:assert/strict';
import { joinParts, languageOf, partsOf, speakText, speedOf } from '../../src/ai/voice.js';

test('the language is read from the letters and the small words', () => {
  assert.equal(languageOf('안녕하세요 hello'), 'ko');
  assert.equal(languageOf('This is the first day of the trip.'), 'en');
  assert.equal(languageOf('Hola, ¿cómo está el niño?'), 'es');
  assert.equal(languageOf('Você não vem com a gente?'), 'pt');
  assert.equal(languageOf('Bonjour, vous êtes très gentil avec le chat.'), 'fr');
  assert.equal(languageOf('123', 'ko'), 'ko');
});

test('a text is cut into sentences the model can take and nothing is lost', () => {
  assert.deepEqual(partsOf('One. Two!\n\nThree 3.5 times?'), [{ text: 'One. Two!', rest: 0.5 }, { text: 'Three 3.5 times?', rest: 0 }]);
  const long = `${'word '.repeat(80)}end, ${'more '.repeat(60)}`;
  const parts = partsOf(long, { longest: 100 });
  assert.ok(parts.every((p) => p.text.length <= 100));
  assert.equal(parts.map((p) => p.text).join(' ').replace(/\s+/g, ' '), long.trim());
  const solid = '가'.repeat(300);
  assert.equal(partsOf(solid, { longest: 120 }).map((p) => p.text).join(''), solid);
  assert.deepEqual(partsOf(' \n … \n'), []);
});

test('the parts are joined with their quiet ends cut and the rests between', () => {
  const sound = new Float32Array(1000); sound.fill(0.5, 400, 600);
  const out = joinParts([sound, sound], [0.1, 0.5], 1000);
  assert.equal(out.length, (200 + 80) * 2 + 100);
  assert.equal(out.filter((v) => v).length, 400);
});

test('each part is spoken in turn in its language and the pace follows the rate', async () => {
  const asked = [];
  const run = async (type, p) => { asked.push([type, p.text, p.steps, p.speed]); return { data: new Float32Array(100).fill(0.5), rate: 1000 }; };
  const r = await speakText('첫 줄입니다\n둘째 <줄>입니다.', { rate: 5, fine: true }, { run, style: async () => new Float32Array(128) });
  assert.equal(r.language, 'ko');
  assert.deepEqual(asked, [['speak', '<ko>첫 줄입니다.</ko>', 14, 1.25], ['speak', '<ko>둘째  줄 입니다.</ko>', 14, 1.25]]);
  assert.equal(r.audio.length, 700);
  assert.deepEqual([speedOf(-10), speedOf(0), speedOf(99)], [0.65, 1.05, 1.45]);
});
