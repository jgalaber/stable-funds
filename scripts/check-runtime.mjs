import { execFileSync } from 'node:child_process';

const requiredNode = '26.15.0';
const requiredPnpm = '12.28.0';
if (process.versions.node !== requiredNode) {
  console.error(`Node ${requiredNode} required; found ${process.versions.node}. Activate fnm and run fnm use.`);
  process.exit(1);
}
let pnpm;
try {
  pnpm = execFileSync('pnpm', ['--version'], { encoding: 'utf8' }).trim();
} catch {
  console.error(`pnpm ${requiredPnpm} required. Run npm install --global pnpm@${requiredPnpm}.`);
  process.exit(1);
}
if (pnpm !== requiredPnpm) {
  console.error(`pnpm ${requiredPnpm} required; found ${pnpm}.`);
  process.exit(1);
}
console.log(`Node ${requiredNode}; pnpm ${requiredPnpm}`);
