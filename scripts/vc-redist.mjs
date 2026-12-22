import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// As DLLs do Visual C++: as do Windows que gera o instalador (as mesmas com que os motores foram testados no CI,
// instaladas pelo Visual C++ Redistributable); sem elas, as da pasta Redist do Visual Studio.
export function vcRedistDirs() {
  const dirs = [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')];
  try {
    const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = execFileSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
    const msvc = join(vs, 'VC', 'Redist', 'MSVC');
    for (const ver of readdirSync(msvc).filter((v) => /^\d+\./.test(v)).sort().reverse()) {
      const x64 = join(msvc, ver, 'x64');
      if (!existsSync(x64)) continue;
      for (const d of readdirSync(x64)) if (/^Microsoft\.VC\d+\.(CRT|OpenMP)$/i.test(d)) dirs.push(join(x64, d));
      if (dirs.length) break;
    }
  } catch {
    /* sem Visual Studio */
  }
  return dirs;
}
