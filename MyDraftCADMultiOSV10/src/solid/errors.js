// What the 3D engine says, in the language of the page. What is not known here stays as it is.
import { lang } from '../i18n.js';

const KO = [
  [/^invalid parameters for `[^`]+`: /, ''],
  [/^unknown (?:sketch )?entity `([^`]+)`$/, (m, a) => `‘${a}’: 찾을 수 없습니다.`],
  [/unknown parameter `([^`]+)`/, (m, a) => `‘${a}’ 매개변수가 없습니다.`],
  [/that dimension is already determined by .*/, '이미 정해진 치수입니다. 다른 구속이 같은 값을 정하고 있습니다.'],
  [/no (?:closed )?profiles?.*/i, '닫힌 윤곽이 없습니다. 끊긴 곳이 없는지 확인하세요.'],
  [/nothing to undo/i, '되돌릴 것이 없습니다.'], [/nothing to redo/i, '다시 할 것이 없습니다.'],
  [/needs? (?:an )?active sketch|no active sketch|not editing a sketch/i, '먼저 스케치를 시작하세요.'],
  [/(?:over-?constrained|conflicts? with).*/i, '다른 구속과 맞지 않습니다.'],
  [/.*(?:does not intersect|don't intersect|do not meet|never meets).*/i, '서로 만나지 않습니다.'],
  [/.*(?:radius|distance|size) (?:is |was )?too (?:large|big).*/i, '값이 너무 큽니다. 더 작게 해 보세요.'],
  [/.*fillet.*(?:fail|could not|can't|cannot).*/i, '모깎기를 만들 수 없습니다. 반지름을 줄이거나 모서리를 나눠서 해 보세요.'],
  [/.*chamfer.*(?:fail|could not|can't|cannot).*/i, '모따기를 만들 수 없습니다. 거리를 줄여 보세요.'],
  [/.*shell.*(?:fail|could not|can't|cannot).*/i, '속을 비울 수 없습니다. 두께를 줄여 보세요.'],
  [/^(?:missing field|needs) `([^`]+)`.*/, (m, a) => `‘${a}’ 값이 필요합니다.`],
  [/must be (?:more than|greater than|above) 0.*|must be positive.*/i, '0보다 커야 합니다.'],
  [/no (?:edge|face|body|curve|point) (?:is )?(?:near|at|named|found).*/i, '고른 것을 찾을 수 없습니다. 다시 골라 주세요.'],
  [/solid\.wasm: \d+/, '3D 엔진 파일(solid.wasm)이 없습니다.'],
  [/^Distance$/, '거리'], [/^Taper(?: angle)?$/i, '옆면 기울기'], [/^Radius$/, '반지름'], [/^Diameter$/, '지름'], [/^Height$/, '높이'], [/^Width$/, '너비'], [/^Length$/, '길이'], [/^Depth$/, '깊이'], [/^Angle$/, '각도'], [/^Thickness$/, '두께'], [/^Count$/, '개수'], [/^Spacing$/, '간격'], [/^Offset$/, '띄우기'],
];
export function translate(t) {
  t = t.replace(/^invalid parameters for `[^`]+`: /, '');
  if (lang() !== 'ko') return t;
  for (const [is, to] of KO) if (is.test(t)) { const out = t.replace(is, to); if (out !== t) return out; }
  return t;
}
