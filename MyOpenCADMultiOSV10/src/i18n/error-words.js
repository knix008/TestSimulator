// Object errors as the user reads them (report panel, tree tips). Builders throw codeError(code, detail),
// whose message is "code: detail"; the kernel throws WebAssembly exceptions or numbers. These turn either
// into a sentence in the UI language, keeping the detail (an object name, a value) after it.

const CODES = {
  kernel: ['기하 커널이 이 모양을 만들지 못했습니다', 'The geometry kernel could not make this shape'],
  kernelOperation: ['기하 커널이 이 연산을 하지 못했습니다(이 모양·모서리에는 맞지 않는 값일 수 있습니다)', 'The geometry kernel could not do this operation (the values may not suit this shape or edge)'],
  badValue: ['값이 맞지 않습니다', 'A value is not valid'],
  missingInput: ['입력 객체가 정해지지 않았습니다', 'An input object is not set'],
  noShape: ['입력에 모양이 없습니다', 'The input has no shape'],
  noSupport: ['붙일 대상(면·평면)이 없습니다', 'There is nothing to attach to (face or plane)'],
  badReference: ['참조한 요소를 찾을 수 없습니다', 'A referenced element cannot be found'],
  noFace: ['면을 만들 수 없습니다(닫힌 윤곽이 필요합니다)', 'No face can be made (a closed outline is needed)'],
  needOne: ['객체가 하나 이상 필요합니다', 'At least one object is needed'],
  needTwo: ['객체가 둘 이상 필요합니다', 'At least two objects are needed'],
  noWire: ['선(와이어)을 만들 수 없습니다', 'No wire can be made'],
  noEdges: ['모서리가 없습니다', 'There are no edges'],
  noBaseSolid: ['바탕이 될 입체가 없습니다', 'There is no base solid'],
  noProfile: ['단면(프로파일)이 없습니다', 'There is no profile'],
  noMesh: ['메시가 없습니다', 'There is no mesh'],
  inputError: ['입력 객체에 오류가 있습니다', 'An input object has an error'],
  noUpToFace: ['"면까지"의 면이 정해지지 않았습니다', 'The face for "up to face" is not set'],
  noSpine: ['경로(스파인)가 없습니다', 'There is no spine path'],
  noSketch: ['스케치가 없습니다', 'There is no sketch'],
  noReference: ['기준 요소가 정해지지 않았습니다', 'The reference is not set'],
  noPoints: ['점이 없습니다', 'There are no points'],
  fitFailed: ['맞추기에 실패했습니다', 'The fit failed'],
  endNotReached: ['끝 위치에 닿지 못했습니다', 'The end position cannot be reached'],
  notPatternable: ['이 특징은 패턴으로 만들 수 없습니다', 'This feature cannot be patterned'],
  noTransformations: ['변환이 하나도 없습니다', 'There are no transformations'],
  noTool: ['공구가 정해지지 않았습니다', 'No tool is set'],
  noOriginals: ['패턴으로 만들 원본이 없습니다', 'There are no features to pattern'],
  noHolePositions: ['구멍 위치(스케치의 원·점)가 없습니다', 'There are no hole positions (circles or points in the sketch)'],
  noFaces: ['면이 없습니다', 'There are no faces'],
  equation: ['수식을 계산할 수 없습니다', 'The equation cannot be evaluated'],
  directionInPlane: ['방향이 스케치 평면 안에 있습니다', 'The direction lies in the sketch plane'],
  cycle: ['순환 참조입니다(객체가 자기 자신에 기대고 있습니다)', 'Circular reference (the object depends on itself)'],
};

/** The stored error text of a result (what errorMessage made) → a sentence in `lang`. */
export function errorText(message, lang = 'ko') {
  const text = String(message ?? '');
  if (!text) return '';
  const i = lang === 'ko' ? 0 : 1;
  if (/^\[object WebAssembly\.Exception\]$|^kernel exception \d+$/.test(text)) return CODES.kernelOperation[i];
  const m = /^([A-Za-z]+)(?::\s*([\s\S]*))?$/.exec(text);
  if (m && CODES[m[1]]) return m[2] ? `${CODES[m[1]][i]}: ${m[2]}` : CODES[m[1]][i];
  return text;
}

export const ERROR_CODES = CODES;
