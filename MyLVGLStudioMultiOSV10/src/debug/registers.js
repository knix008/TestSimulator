// The registers of a processor, sorted into the groups the Registers panel shows.

const GROUPS = [
  ["general", /^(r[a-d]x|r[sd]i|r[sb]p|r\d{1,2}|rip|eflags|e[a-d]x|e[sd]i|e[sb]p|eip|x\d{1,2}|sp|pc|cpsr)$/],
  ["segment", /^([c-g]s|ss)$/],
  ["float", /^(st[0-7]|fctrl|fstat|ftag)$/],
  ["vector", /^(xmm\d{1,2}|mxcsr|v\d{1,2}|fpsr|fpcr)$/],
];
export const REGISTER_GROUPS = GROUPS.map(([id]) => id);

/** [{ number, name, group }] of the names GDB gives; those of no group (parts of others) stay out. */
export function sortRegisters(names) {
  return names.flatMap((name, number) => {
    const group = GROUPS.find(([, pattern]) => pattern.test(name))?.[0];
    return group ? [{ number, name, group }] : [];
  });
}

/** The 16 bytes of a vector register in GDB's hexadecimal form, as one number. */
export function vectorHex(value) {
  const whole = /(?:uint128|u) = (0x[0-9a-f]+)/.exec(value) ?? /^(0x[0-9a-f]+)$/.exec(value);
  return whole ? `0x${whole[1].slice(2).padStart(32, "0")}` : value;
}

/** The same as four single-precision numbers, lowest first. */
export function vectorFloats(hex) {
  if (!/^0x[0-9a-f]{32}$/.test(hex)) return "";
  const view = new DataView(new ArrayBuffer(4));
  return [3, 2, 1, 0].map((part) => {
    view.setUint32(0, Number.parseInt(hex.slice(2 + part * 8, 10 + part * 8), 16));
    return String(Number(view.getFloat32(0).toPrecision(7)));
  }).join(", ");
}

/** What is shown beside a register's hexadecimal value. */
export function describeRegister({ name, group }, hex, natural) {
  if (group === "vector") return name.startsWith("xmm") || /^v\d/.test(name) ? vectorFloats(hex) : "";
  if (name === "eflags" || name === "cpsr") return /^\[/.test(natural) ? natural : "";
  if (group === "float") return natural;
  if (!/^0x[0-9a-f]+$/.test(hex)) return "";
  return BigInt.asIntN(64, BigInt(hex)).toString();
}
