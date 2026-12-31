import { deployCpanel, releaseCpanel } from './cpanel';
import { deployVps, releaseVps } from './vps';

// npm run release -- <target> [options] builds a bundle into release/; npm run deploy -- <target> <args> ships one.
// Each target is one kind of server. vps: docs/runbooks/deploy-vps.md; cpanel (shipped by upload, so deploy only
// says how): docs/runbooks/deploy-cpanel.md.
type Target = Record<'release' | 'deploy', (args: string[]) => Promise<void>>;

const TARGETS = new Map<string, Target>([
  ['vps', { release: releaseVps, deploy: deployVps }],
  ['cpanel', { release: releaseCpanel, deploy: deployCpanel }],
]);

async function main(): Promise<void> {
  const [action, name, ...args] = process.argv.slice(2);
  if (action !== 'release' && action !== 'deploy') throw new Error(`Unknown action "${action}": release or deploy`);
  const target = name === undefined ? undefined : TARGETS.get(name);
  if (!target) throw new Error(`Name a target: npm run ${action} -- <${[...TARGETS.keys()].join('|')}> ...`);
  await target[action](args);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
