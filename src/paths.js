import path from 'node:path';

export function resolvePaths({ env = process.env, platform = process.platform } = {}) {
  if (platform !== 'win32') throw new Error('Daozai Agent Approvals currently supports Windows only');
  const local = env.LOCALAPPDATA;
  const roaming = env.APPDATA;
  if (!local || !roaming) throw new Error('LOCALAPPDATA and APPDATA are required');
  const dataDir = path.join(local, 'DaozaiAgentApprovals');
  return {
    dataDir,
    appDir: path.join(dataDir, 'app'),
    snapshotPath: path.join(dataDir, 'approvals.json'),
    livePath: path.join(dataDir, 'live.json'),
    logPath: path.join(dataDir, 'bridge.log'),
    pidPath: path.join(dataDir, 'bridge.pid'),
    pluginDir: path.join(roaming, 'Daozai', 'local-plugins', 'chentaoxing.agent-approvals'),
    pluginRecordPath: path.join(roaming, 'Daozai', 'local-plugins', 'local-chentaoxing.agent-approvals.json'),
    qoderCandidatePath: path.join(dataDir, 'qoder-candidates.jsonl'),
    eventPath: path.join(dataDir, 'events.jsonl'),
    get qoderEventPath() { return this.eventPath; }
  };
}
