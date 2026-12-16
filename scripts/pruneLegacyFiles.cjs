const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const REMOVED_LEGACY_FILES = [
  'src/components/PresentMonSetupModal.tsx',
  'src/components/hardware/BenchmarksAndDatabasePanel.tsx',
  'src/components/hardware/CompatibilityUpgradeAdvisorPanel.tsx',
  'src/components/hardware/GamingPerformancePanel.tsx',
  'src/components/hardware/HealthDiagnosticsPanel.tsx',
  'src/components/hardware/OpenSourceToolsPanel.tsx',
  'src/components/hardware/PcCleanerPanel.tsx',
  'src/components/hardware/SharedIntelligenceUi.tsx',
  'src/components/hardware/SystemInventoryPortsPanel.tsx',
  'src/data/hardwareDatabase.ts',
  'src/services/hardwareIntelligence.ts',
  'src/services/presentMonSetup.ts',
  'electron/hardware/presentMonManager.cjs',
  'electron/hardware/openSourceToolsManager.cjs',
  'electron/hardware/lhmLibBridge.cjs',
  'electron/hardware/pcCleaner.cjs',
  'electron/hardware/gamingSessionManager.cjs',
  'electron/hardware/benchmarkRunner.cjs',
  'electron/hardware/bottleneckAnalyzer.cjs',
  'electron/hardware/hardwareDbManager.cjs',
  'electron/hardware/deepInventoryCollector.cjs',
  'electron/hardware/hardwareIntelligenceIpc.cjs',
  'src/components/DesktopAppModal.tsx',
  'src/components/SyncModal.tsx',
  'src/components/deals/ApiCredentialsModal.tsx',
  'src/workers/cpuBench.worker.ts',
  'scripts/perfAuditBenchmark.cjs',
];

let removedCount = 0;
for (const relPath of REMOVED_LEGACY_FILES) {
  const fullPath = path.join(ROOT, relPath);
  if (fs.existsSync(fullPath)) {
    fs.rmSync(fullPath, { force: true });
    removedCount += 1;
    console.log(`Pruned stale legacy file: ${relPath}`);
  }
}

console.log(
  removedCount > 0
    ? `Pruned ${removedCount} stale legacy file(s).`
    : 'Workspace clean: zero stale legacy files found.'
);
