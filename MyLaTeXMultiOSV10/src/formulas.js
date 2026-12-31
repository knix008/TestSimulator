// What the formula editor offers besides the shapes and signs of inserts.js: the ones used most, functions, and
// well-known formulas to begin with.
import { MATH, SIGNS } from './inserts.js';

const all = MATH.slice(1).flatMap((g) => g[3]);
const shape = (id) => { const x = all.find((e) => e[0] === id); return { tex: x[4], ko: x[1], en: x[2], face: x[3], pkg: x[5].pkg ?? '' }; };
const sign = (c) => { const x = SIGNS.flatMap((g) => g[3]).find((s) => s[0] === `\\${c}`); return { tex: `${x[0]} `, ko: x[0], en: x[0], face: x[1], pkg: x[2] ?? '' }; };
/** Always at hand in the editor: shapes in the first row, signs in the second. */
export const OFTEN = [
  ['frac', 'pow', 'low', 'both', 'sqrt', 'root', 'sum', 'prod', 'int', 'lim', 'partial', 'paren', 'brack', 'brace', 'abs', 'pmatrix', 'cases', 'vec', 'hat', 'mtext'].map(shape),
  ['alpha', 'beta', 'gamma', 'theta', 'lambda', 'mu', 'pi', 'sigma', 'omega', 'Delta', 'infty', 'pm', 'times', 'cdot', 'leq', 'geq', 'neq', 'approx', 'to', 'in'].map(sign),
];
/** The signs of the panel at the left that are used most: [group, index] as SIGNS counts them. */
export const OFTEN_SIGNS = ['alpha', 'beta', 'theta', 'lambda', 'pi', 'sigma', 'infty', 'partial', 'pm', 'times', 'cdot', 'leq', 'geq', 'neq', 'approx', 'in', 'to', 'Rightarrow'].map((c) => { for (const g of SIGNS) { const i = g[3].findIndex((s) => s[0] === `\\${c}`); if (i >= 0) return [g[0], i]; } throw new Error(c); });
export const FUNCTIONS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp', 'det', 'gcd', 'dim', 'ker', 'arg', 'deg', 'sup', 'inf', 'min', 'max', 'Pr', 'hom', 'lg', 'limsup', 'liminf'];

/** [Korean, English, [[Korean, English, formula]]] */
export const READY = [
  ['대수', 'Algebra', [
    ['근의 공식', 'Quadratic formula', 'x = \\frac{-b \\pm \\sqrt{b^{2} - 4ac}}{2a}'], ['완전제곱식', 'Square of a sum', '(a + b)^{2} = a^{2} + 2ab + b^{2}'], ['이항 정리', 'Binomial theorem', '(x + y)^{n} = \\sum_{k=0}^{n} \\binom{n}{k} x^{n-k} y^{k}'],
    ['등차수열의 합', 'Arithmetic series', 'S_{n} = \\frac{n (a_{1} + a_{n})}{2}'], ['등비수열의 합', 'Geometric series', '\\sum_{k=0}^{n-1} a r^{k} = a \\, \\frac{1 - r^{n}}{1 - r}'], ['로그의 성질', 'Change of base', '\\log_{a} b = \\frac{\\ln b}{\\ln a}'],
  ]],
  ['기하와 삼각', 'Geometry and trigonometry', [
    ['피타고라스 정리', 'Pythagoras', 'a^{2} + b^{2} = c^{2}'], ['코사인 법칙', 'Law of cosines', 'c^{2} = a^{2} + b^{2} - 2ab \\cos C'], ['사인 법칙', 'Law of sines', '\\frac{a}{\\sin A} = \\frac{b}{\\sin B} = \\frac{c}{\\sin C} = 2R'],
    ['덧셈 정리', 'Angle addition', '\\sin(\\alpha \\pm \\beta) = \\sin \\alpha \\cos \\beta \\pm \\cos \\alpha \\sin \\beta'], ['오일러 공식', "Euler's formula", 'e^{i \\theta} = \\cos \\theta + i \\sin \\theta'], ['두 점 사이의 거리', 'Distance', 'd = \\sqrt{(x_{2} - x_{1})^{2} + (y_{2} - y_{1})^{2}}'],
  ]],
  ['미적분', 'Calculus', [
    ['미분의 정의', 'Derivative', "f'(x) = \\lim_{h \\to 0} \\frac{f(x + h) - f(x)}{h}"], ['미적분의 기본 정리', 'Fundamental theorem', '\\int_{a}^{b} f(x) \\, dx = F(b) - F(a)'], ['부분 적분', 'Integration by parts', '\\int u \\, dv = uv - \\int v \\, du'],
    ['연쇄 법칙', 'Chain rule', '\\frac{dy}{dx} = \\frac{dy}{du} \\cdot \\frac{du}{dx}'], ['테일러 급수', 'Taylor series', 'f(x) = \\sum_{n=0}^{\\infty} \\frac{f^{(n)}(a)}{n!} (x - a)^{n}'], ['가우스 적분', 'Gaussian integral', '\\int_{-\\infty}^{\\infty} e^{-x^{2}} \\, dx = \\sqrt{\\pi}'],
    ['푸리에 변환', 'Fourier transform', '\\hat{f}(\\xi) = \\int_{-\\infty}^{\\infty} f(x) \\, e^{-2 \\pi i x \\xi} \\, dx'], ['스토크스 정리', "Stokes' theorem", '\\oint_{C} \\mathbf{F} \\cdot d\\mathbf{r} = \\iint_{S} (\\nabla \\times \\mathbf{F}) \\cdot d\\mathbf{S}'],
  ]],
  ['선형대수', 'Linear algebra', [
    ['연립방정식', 'System of equations', '\\begin{cases} ax + by = e \\\\ cx + dy = f \\end{cases}'], ['행렬 곱하기 벡터', 'Matrix times vector', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\begin{pmatrix} x \\\\ y \\end{pmatrix} = \\begin{pmatrix} e \\\\ f \\end{pmatrix}'], ['2×2 역행렬', 'Inverse of 2×2', 'A^{-1} = \\frac{1}{ad - bc} \\begin{pmatrix} d & -b \\\\ -c & a \\end{pmatrix}'],
    ['고윳값', 'Eigenvalues', '\\det(A - \\lambda I) = 0'], ['점 세 개가 있는 행렬', 'Matrix with dots', 'A = \\begin{pmatrix} a_{11} & \\cdots & a_{1n} \\\\ \\vdots & \\ddots & \\vdots \\\\ a_{m1} & \\cdots & a_{mn} \\end{pmatrix}'], ['내적', 'Dot product', '\\vec{a} \\cdot \\vec{b} = \\left| \\vec{a} \\right| \\left| \\vec{b} \\right| \\cos \\theta'],
  ]],
  ['확률과 통계', 'Probability and statistics', [
    ['평균', 'Mean', '\\bar{x} = \\frac{1}{n} \\sum_{i=1}^{n} x_{i}'], ['표준편차', 'Standard deviation', '\\sigma = \\sqrt{\\frac{1}{N} \\sum_{i=1}^{N} (x_{i} - \\mu)^{2}}'], ['정규 분포', 'Normal distribution', 'f(x) = \\frac{1}{\\sigma \\sqrt{2 \\pi}} \\, e^{-\\frac{(x - \\mu)^{2}}{2 \\sigma^{2}}}'],
    ['베이즈 정리', "Bayes' theorem", 'P(A \\mid B) = \\frac{P(B \\mid A) \\, P(A)}{P(B)}'], ['이항 분포', 'Binomial distribution', 'P(X = k) = \\binom{n}{k} p^{k} (1 - p)^{n-k}'], ['상관 계수', 'Correlation', 'r = \\frac{\\sum (x_{i} - \\bar{x})(y_{i} - \\bar{y})}{\\sqrt{\\sum (x_{i} - \\bar{x})^{2} \\sum (y_{i} - \\bar{y})^{2}}}'],
  ]],
  ['물리', 'Physics', [
    ['질량과 에너지', 'Mass and energy', 'E = m c^{2}'], ['운동 방정식', "Newton's second law", '\\mathbf{F} = m \\frac{d^{2} \\mathbf{r}}{dt^{2}}'], ['만유인력', 'Gravitation', 'F = G \\frac{m_{1} m_{2}}{r^{2}}'], ['슈뢰딩거 방정식', 'Schrödinger equation', 'i \\hbar \\frac{\\partial}{\\partial t} \\Psi = \\hat{H} \\Psi'],
    ['맥스웰 방정식', "Maxwell's equations", '\\nabla \\cdot \\mathbf{E} &= \\frac{\\rho}{\\varepsilon_{0}} \\\\ \\nabla \\cdot \\mathbf{B} &= 0 \\\\ \\nabla \\times \\mathbf{E} &= -\\frac{\\partial \\mathbf{B}}{\\partial t} \\\\ \\nabla \\times \\mathbf{B} &= \\mu_{0} \\mathbf{J} + \\mu_{0} \\varepsilon_{0} \\frac{\\partial \\mathbf{E}}{\\partial t}'], ['이상 기체', 'Ideal gas', 'PV = nRT'], ['로런츠 인자', 'Lorentz factor', '\\gamma = \\frac{1}{\\sqrt{1 - \\frac{v^{2}}{c^{2}}}}'], ['파동 방정식', 'Wave equation', '\\frac{\\partial^{2} u}{\\partial t^{2}} = c^{2} \\nabla^{2} u'],
  ]],
];
