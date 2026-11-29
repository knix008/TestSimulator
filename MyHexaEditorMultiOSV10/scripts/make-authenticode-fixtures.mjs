// Makes the Authenticode test fixtures in test/fixtures/authenticode (Windows only; run by hand, the results are
// committed): a tiny x64 PE (1 KiB, one .text section) signed by Windows' own signer (Set-AuthenticodeSignature)
// with throw-away certificates — so the Rust verifier (crates/hexcore/src/authenticode.rs) is checked against
// signatures it did not make itself.
//   rsa-sha256.exe   RSA 2048 leaf signed by an RSA test root, SHA-256, chain of 2 (leaf, root)
//   rsa-sha1.exe     self-signed RSA 2048 code-signing certificate, SHA-1
//   ecdsa-p256.exe   self-signed ECDSA P-256 code-signing certificate, SHA-256
//   ecdsa-p384.exe   self-signed ECDSA P-384 code-signing certificate (SHA-384 asked; Windows signs with SHA-256)
//   unsigned.exe     the PE before signing
// The certificates are made in Cert:\CurrentUser\My and removed again (with their keys) afterwards; nothing is
// added to a trusted store and no timestamp server is used (offline).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = path.join(root, 'test', 'fixtures', 'authenticode');
mkdirSync(dir, { recursive: true });

/** A 1 KiB PE32+ console program: headers (0x200) and .text (0x200 at RVA 0x1000: xor eax, eax; ret). */
function tinyPe() {
  const b = Buffer.alloc(0x400);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(0x40, 0x3C);
  b.write('PE\0\0', 0x40, 'latin1');
  b.writeUInt16LE(0x8664, 0x44); b.writeUInt16LE(1, 0x46); b.writeUInt32LE(0x66000000, 0x48);
  b.writeUInt16LE(0xF0, 0x54); b.writeUInt16LE(0x22, 0x56);
  const o = 0x58;
  b.writeUInt16LE(0x20B, o); b[o + 2] = 14;
  b.writeUInt32LE(0x200, o + 4); b.writeUInt32LE(0x1000, o + 16); b.writeUInt32LE(0x1000, o + 20);
  b.writeBigUInt64LE(0x140000000n, o + 24);
  b.writeUInt32LE(0x1000, o + 32); b.writeUInt32LE(0x200, o + 36);
  b.writeUInt16LE(6, o + 40); b.writeUInt16LE(6, o + 48);
  b.writeUInt32LE(0x2000, o + 56); b.writeUInt32LE(0x200, o + 60);
  b.writeUInt16LE(3, o + 68); b.writeUInt16LE(0x8160, o + 70);
  b.writeBigUInt64LE(0x100000n, o + 72); b.writeBigUInt64LE(0x1000n, o + 80); b.writeBigUInt64LE(0x100000n, o + 88); b.writeBigUInt64LE(0x1000n, o + 96);
  b.writeUInt32LE(16, o + 108);
  const s = o + 0xF0;
  b.write('.text', s, 'latin1');
  b.writeUInt32LE(0x40, s + 8); b.writeUInt32LE(0x1000, s + 12); b.writeUInt32LE(0x200, s + 16); b.writeUInt32LE(0x200, s + 20);
  b.writeUInt32LE(0x60000020, s + 36);
  Buffer.from([0x31, 0xC0, 0xC3]).copy(b, 0x200);
  b.write('MyHexaMaster Authenticode test fixture', 0x210, 'latin1');
  return b;
}

const pe = tinyPe();
writeFileSync(path.join(dir, 'unsigned.exe'), pe);
const variants = [
  { file: 'rsa-sha256.exe', hash: 'SHA256', key: 'RSA', chain: true },
  { file: 'rsa-sha1.exe', hash: 'SHA1', key: 'RSA' },
  { file: 'ecdsa-p256.exe', hash: 'SHA256', key: 'ECDSA_nistP256' },
  { file: 'ecdsa-p384.exe', hash: 'SHA384', key: 'ECDSA_nistP384' },
];
for (const v of variants) writeFileSync(path.join(dir, v.file), pe);

const q = (s) => `'${s.replace(/'/g, "''")}'`;
const lines = [
  "$ErrorActionPreference = 'Stop'",
  '$made = @()',
  "$nb = Get-Date '2025-01-01'; $na = Get-Date '2045-01-01'",
  'try {',
];
for (const [i, v] of variants.entries()) {
  const file = path.join(dir, v.file);
  const keyArgs = v.key === 'RSA' ? '-KeyAlgorithm RSA -KeyLength 2048' : `-KeyAlgorithm ${v.key}`;
  if (v.chain) {
    lines.push(`  $root${i} = New-SelfSignedCertificate -Subject 'CN=MyHexaMaster Test Root, O=MyHexaMaster Tests, C=KR' -CertStoreLocation Cert:\\CurrentUser\\My ${keyArgs} -KeyUsage CertSign,CRLSign,DigitalSignature -TextExtension @('2.5.29.19={critical}{text}ca=1&pathlength=1') -NotBefore $nb -NotAfter $na -HashAlgorithm SHA256`);
    lines.push(`  $made += $root${i}`);
    lines.push(`  $c${i} = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=MyHexaMaster Test Signer, O=MyHexaMaster Tests, C=KR' -Signer $root${i} -CertStoreLocation Cert:\\CurrentUser\\My ${keyArgs} -NotBefore $nb -NotAfter (Get-Date '2040-01-01') -HashAlgorithm SHA256`);
  } else {
    lines.push(`  $c${i} = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=MyHexaMaster Test ${v.key} ${v.hash}, O=MyHexaMaster Tests, C=KR' -CertStoreLocation Cert:\\CurrentUser\\My ${keyArgs} -NotBefore $nb -NotAfter $na -HashAlgorithm ${v.hash === 'SHA1' ? 'SHA256' : v.hash}`);
  }
  lines.push(`  $made += $c${i}`);
  lines.push(`  $r = Set-AuthenticodeSignature -FilePath ${q(file)} -Certificate $c${i} -HashAlgorithm ${v.hash} -IncludeChain All`);
  lines.push(`  Write-Output ('${v.file}: ' + $r.Status + ' ' + $r.StatusMessage)`);
}
lines.push('} finally {');
lines.push("  foreach ($c in $made) { Remove-Item -Path ('Cert:\\CurrentUser\\My\\' + $c.Thumbprint) -DeleteKey -ErrorAction SilentlyContinue }");
lines.push("  foreach ($c in $made) { if (Test-Path ('Cert:\\CurrentUser\\CA\\' + $c.Thumbprint)) { Remove-Item -Path ('Cert:\\CurrentUser\\CA\\' + $c.Thumbprint) -ErrorAction SilentlyContinue } }");
lines.push("  Write-Output ('removed ' + $made.Count + ' test certificates')");
lines.push('}');
const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', lines.join('\n')], { encoding: 'utf8' });
console.log(out.trim());
