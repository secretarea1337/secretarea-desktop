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
  assert.match(mainSrc, /currentCommitSha:\s*buildMeta\.commitSha/);
  assert.match(mainSrc, /currentWorkflowRunId:\s*buildMeta\.workflowRunId/);
});

test('deterministic build provenance prevents false v1.0.0 self-update loops even when publish-release runs >20 minutes later', () => {
  const { parseEmbeddedBuildProvenance } = require('../electron/updaterEvaluator.cjs');

  // GitHub API often sets target_commitish to "main"; provenance must read from embedded metadata instead
  const ghSameRunDelayed = {
    tag_name: 'v1.0.0',
    target_commitish: 'main',
    published_at: '2026-12-08T02:10:00.000Z',
    body: '## What changed\n- Stabilized release\n\n<!-- secretarea-build-meta:{"version":"1.0.0","commitSha":"abcdef1234567890","workflowRunId":"99887766","workflowRunAttempt":"1","builtAt":"2026-12-08T01:25:00.000Z"} -->',
    assets: [
      { id: 101, name: 'SecretArea-1.0.0-linux-amd64.deb', size: 81000000, digest: 'sha256:deb-run-1', updated_at: '2026-12-08T02:10:00.000Z' },
    ],
  };

  const ghSig = extractGithubReleaseSignature(ghSameRunDelayed, 'linux', 'x64', 'deb');
  assert.equal(ghSig.commitSha, 'abcdef1234567890');
  assert.equal(ghSig.workflowRunId, '99887766');
  assert.equal(ghSig.workflowRunAttempt, '1');
  assert.equal(parseEmbeddedBuildProvenance(ghSameRunDelayed.body).commitSha, 'abcdef1234567890');

  // Fresh .deb installation: builtAt was 45 minutes BEFORE published_at, but commitSha + workflowRunId match!
  const freshDebCheck = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-08T01:25:00.000Z',
    currentCommitSha: 'abcdef1234567890',
    currentWorkflowRunId: '99887766',
    currentWorkflowRunAttempt: '1',
    installedSignature: null,
    remoteVersion: ghSig.version,
    remoteSha512: ghSig.sha512,
    remoteReleaseDate: ghSig.releaseDate,
    remoteCommitSha: ghSig.commitSha,
    remoteWorkflowRunId: ghSig.workflowRunId,
    remoteWorkflowRunAttempt: ghSig.workflowRunAttempt,
  });
  assert.equal(freshDebCheck.updateAvailable, false);
  assert.equal(freshDebCheck.reason, 'adopted-initial-build');
  assert.equal(freshDebCheck.adoptSignature.commitSha, 'abcdef1234567890');
  assert.equal(freshDebCheck.adoptSignature.workflowRunId, '99887766');

  // Genuine force_release rebuild on SAME commit & SAME version produces a new workflowRunId -> triggers update!
  const rebuiltSameCommit = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-08T01:25:00.000Z',
    currentCommitSha: 'abcdef1234567890',
    currentWorkflowRunId: '99887766',
    currentWorkflowRunAttempt: '1',
    installedSignature: null,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha256:deb-run-2',
    remoteReleaseDate: '2026-12-08T04:00:00.000Z',
    remoteCommitSha: 'abcdef1234567890',
    remoteWorkflowRunId: '99889999',
    remoteWorkflowRunAttempt: '1',
  });
  assert.equal(rebuiltSameCommit.updateAvailable, true);
  assert.equal(rebuiltSameCommit.reason, 'same-version');
  assert.equal(rebuiltSameCommit.adoptSignature, null);

  // New commit pushed on SAME version v1.0.0 triggers update immediately
  const newerCommitSameVersion = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-08T01:25:00.000Z',
    currentCommitSha: 'abcdef1234567890',
    currentWorkflowRunId: '99887766',
    installedSignature: freshDebCheck.adoptSignature,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha256:deb-commit-2',
    remoteReleaseDate: '2026-12-08T01:40:00.000Z',
    remoteCommitSha: '1122334455667788',
    remoteWorkflowRunId: '99890001',
  });
  assert.equal(newerCommitSameVersion.updateAvailable, true);
  assert.equal(newerCommitSameVersion.reason, 'same-version');

  // Missing provenance metadata on fresh install (legacy release) with 45-minute CI gap must NOT falsely prompt update
  const missingProvenanceDelayed = evaluateUpdateAvailability({
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-08T01:00:00.000Z',
    installedSignature: null,
    remoteVersion: '1.0.0',
    remoteSha512: 'sha256:legacy-deb',
    remoteReleaseDate: '2026-12-08T01:45:00.000Z',
  });
  assert.equal(missingProvenanceDelayed.updateAvailable, false);
  assert.equal(missingProvenanceDelayed.reason, 'adopted-initial-build');

  // latest*.yml candidate provenance parsing (buildCommitSha / workflowRunId + HTML comment fallback)
  const ymlSig = extractUpdateCandidateSignature(
    {
      version: '1.0.0',
      releaseDate: '2026-12-08T02:10:00.000Z',
      buildCommitSha: 'deadbeef1234',
      workflowRunId: '55443322',
      files: [{ url: 'SecretArea-1.0.0-linux-x86_64.AppImage', sha512: 'appimage-sha' }],
    },
    'linux',
    'x64'
  );
  assert.equal(ymlSig.commitSha, 'deadbeef1234');
  assert.equal(ymlSig.workflowRunId, '55443322');
  assert.equal(ymlSig.sha512, 'appimage-sha');

  // Startup reconciliation promotes pendingUpdateInstall with new provenance & clears stale signature
  const postUpdate = reconcileStartupUpdateState({
    settings: {
      pendingUpdateInstall: {
        version: '1.0.0',
        previousVersion: '1.0.0',
        previousBuiltAt: '2026-12-08T01:25:00.000Z',
        previousCommitSha: 'abcdef1234567890',
        previousWorkflowRunId: '99887766',
        sha512: 'appimage-new-sha',
        commitSha: '1122334455667788',
        workflowRunId: '99890001',
        releaseDate: '2026-12-08T03:00:00.000Z',
      },
    },
    currentVersion: '1.0.0',
    currentBuiltAt: '2026-12-08T02:35:00.000Z',
    currentCommitSha: '1122334455667788',
    currentWorkflowRunId: '99890001',
  });
  assert.equal(postUpdate.justUpdatedSameVersion, true);
  assert.equal(postUpdate.nextSettings.installedReleaseSignature.commitSha, '1122334455667788');
  assert.equal(postUpdate.nextSettings.installedReleaseSignature.workflowRunId, '99890001');
});
