const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  UPDATE_HISTORY_RESET_EPOCH,
  compareSemverVersions,
  extractUpdateCandidateSignature,
  extractGithubReleaseSignature,
  evaluateUpdateAvailability,
  reconcileStartupUpdateState,
} = require('../electron/updaterEvaluator.cjs');

test('evaluateUpdateAvailability detects upgrades, downgrades (v1.0.15 -> v1.0.0), and prevents same-build loops', () => {
  const upgrade = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-01T10:00:00.000Z',
    installedSignature: null,
    remoteVersion: '1.0.1',
    remoteSha512: 'sha-101',
    remoteReleaseDate: '2026-12-02T10:00:00.000Z',
  });
  assert.equal(upgrade.updateAvailable, true);
  assert.equal(upgrade.reason, 'upgrade');

  const downgrade = evaluateUpdateAvailability({
    currentVersion: '1.0.15',
    currentBuiltAt: '2026-11-30T10:00:00.000Z',
    installedSignature: null,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha-100',
    remoteReleaseDate: '2026-12-01T10:05:00.000Z',
    allowDowngrade: true,
  });
  assert.equal(downgrade.updateAvailable, true);
  assert.equal(downgrade.reason, 'downgrade');

  // Fresh CI build whose releaseDate is ~4 minutes after Vite bundle timestamp adopts sha512 without self-updating
  const initialSameVersion = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-01T10:00:00.000Z',
    installedSignature: null,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha-build-a',
    remoteReleaseDate: '2026-12-01T10:04:00.000Z',
  });
  assert.equal(initialSameVersion.updateAvailable, false);
  assert.equal(initialSameVersion.reason, 'adopted-initial-build');
  assert.deepEqual(initialSameVersion.adoptSignature, {
    version: '1.0.0',
    builtAt: '2026-12-01T10:00:00.000Z',
    sha512: 'sha-build-a',
    releaseDate: '2026-12-01T10:04:00.000Z',
  });

  // Subsequent check against the same sha512 does NOT update
  const sameBuildCheck = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-01T10:00:00.000Z',
    installedSignature: initialSameVersion.adoptSignature,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha-build-a',
    remoteReleaseDate: '2026-12-01T10:04:00.000Z',
  });
  assert.equal(sameBuildCheck.updateAvailable, false);
  assert.equal(sameBuildCheck.reason, 'same-build');

  // Pushing a new build on the SAME tag v1.0.0 (even 2 minutes later!) changes sha512 -> triggers update
  const republishedSameVersion = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-01T10:00:00.000Z',
    installedSignature: initialSameVersion.adoptSignature,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha-build-b',
    remoteReleaseDate: '2026-12-01T10:06:00.000Z',
  });
  assert.equal(republishedSameVersion.updateAvailable, true);
  assert.equal(republishedSameVersion.reason, 'same-version');
});

test('reconcileStartupUpdateState promotes downloaded same-version build and cleans pre-reset v1.0.15 settings', () => {
  const reconciledSameVersion = reconcileStartupUpdateState({
    settings: {
      onboardingCompleted: true,
      lastSeenVersion: '1.0.0',
      lastOnboardedVersion: '1.0.0',
      pendingUpdateInstall: {
        version: '1.0.0',
        previousVersion: '1.0.0',
        previousBuiltAt: '2026-12-01T10:00:00.000Z',
        sha512: 'sha-build-b',
        releaseDate: '2026-12-01T10:06:00.000Z',
      },
    },
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-01T10:05:30.000Z',
  });
  assert.equal(reconciledSameVersion.changed, true);
  assert.equal(reconciledSameVersion.shouldClearCaches, true);
  assert.equal(reconciledSameVersion.justUpdatedSameVersion, true);
  assert.equal(reconciledSameVersion.nextSettings.pendingUpdateInstall, undefined);
  assert.deepEqual(reconciledSameVersion.nextSettings.installedReleaseSignature, {
    version: '1.0.0',
    builtAt: '2026-12-01T10:05:30.000Z',
    sha512: 'sha-build-b',
    releaseDate: '2026-12-01T10:06:00.000Z',
  });

  // Checking immediately after restart must NOT loop on sha-build-b
  const afterRestartCheck = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-01T10:05:30.000Z',
    installedSignature: reconciledSameVersion.nextSettings.installedReleaseSignature,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha-build-b',
    remoteReleaseDate: '2026-12-01T10:06:00.000Z',
  });
  assert.equal(afterRestartCheck.updateAvailable, false);
  assert.equal(afterRestartCheck.reason, 'same-build');

  // Downgrade rollback from pre-reset v1.0.15 resets epoch and onboarded marker cleanly
  const rollbackCleanup = reconcileStartupUpdateState({
    settings: {
      onboardingCompleted: true,
      lastSeenVersion: '1.0.15',
      lastOnboardedVersion: '1.0.15',
    },
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-01T12:00:00.000Z',
  });
  assert.equal(rollbackCleanup.changed, true);
  assert.equal(rollbackCleanup.shouldClearCaches, true);
  assert.equal(rollbackCleanup.previousPreResetVersion, '1.0.15');
  assert.equal(rollbackCleanup.nextSettings.updateHistoryEpoch, UPDATE_HISTORY_RESET_EPOCH);
  assert.equal(rollbackCleanup.nextSettings.lastOnboardedVersion, '1.0.0');
});

test('extractUpdateCandidateSignature picks arch-specific macOS zip and Windows/Linux assets cleanly', () => {
  const macInfo = {
    version: '1.0.0',
    releaseDate: '2026-12-01T12:00:00.000Z',
    files: [
      { url: 'SecretArea-1.0.0-mac-arm64.zip', sha512: 'arm-sha' },
      { url: 'SecretArea-1.0.0-mac-x64.zip', sha512: 'x64-sha' },
    ],
  };
  assert.equal(
    extractUpdateCandidateSignature(macInfo, 'darwin', 'arm64').sha512,
    'arm-sha'
  );
  assert.equal(
    extractUpdateCandidateSignature(macInfo, 'darwin', 'x64').sha512,
    'x64-sha'
  );

  const ghRelease = {
    tag_name: 'v1.0.0',
    published_at: '2026-12-01T12:00:00.000Z',
    assets: [
      { id: 1, name: 'SecretArea-linux-amd64.deb', size: 80000000, digest: 'sha256:debhash' },
      { id: 2, name: 'SecretArea-macOS-AppleSilicon.dmg', size: 95000000, digest: 'sha256:armdmg' },
    ],
  };
  assert.equal(
    extractGithubReleaseSignature(ghRelease, 'linux', 'x64', 'deb').sha512,
    'sha256:debhash'
  );
  assert.equal(
    extractGithubReleaseSignature(ghRelease, 'darwin', 'arm64', null).sha512,
    'sha256:armdmg'
  );
  assert.equal(compareSemverVersions('1.0.15', '1.0.0'), 1);
});

test('electron/main.cjs enables allowDowngrade and hooks evaluateUpdateAvailability', () => {
  const mainSrc = fs.readFileSync(path.resolve(__dirname, '../electron/main.cjs'), 'utf8');
  assert.match(mainSrc, /autoUpdater\.allowDowngrade\s*=\s*true/);
  assert.match(mainSrc, /autoUpdater\.isUpdateAvailable\s*=\s*async\s*\(updateInfo\)/);
  assert.match(mainSrc, /evaluateUpdateAvailability\(/);
  assert.match(mainSrc, /reconcileStartupUpdateState\(/);
});
