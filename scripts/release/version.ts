import { capture } from './processes';

export interface ReleaseVersion {
  tag: string;
  commit: string;
  dirty: boolean;
  createdAt: string;
}

export async function releaseVersion(repo: string, allowDirty: boolean, now = new Date()): Promise<ReleaseVersion> {
  const dirty = (await capture('git', ['status', '--porcelain'], repo)) !== '';
  if (dirty && !allowDirty) {
    throw new Error(
      'The working tree has uncommitted changes: commit them first, or pass --allow-dirty for a test build',
    );
  }
  const commit = await capture('git', ['rev-parse', 'HEAD'], repo);
  const shortCommit = await capture('git', ['rev-parse', '--short=7', 'HEAD'], repo);
  const createdAt = now.toISOString();
  const minute = createdAt.slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  return { tag: `${minute}-${shortCommit}${dirty ? '-dirty' : ''}`, commit, dirty, createdAt };
}
