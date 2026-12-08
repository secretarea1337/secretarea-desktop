const UPDATE_HISTORY_RESET_EPOCH = '2026-12-01-reset-v1.0.0';
const DEFAULT_SAME_BUILD_CI_WINDOW_MS = 20 * 60 * 1000;
const EMBEDDED_BUILD_META_RE = /<!--\s*secretarea-build-meta:(\{[\s\S]{1,1024}?\})\s*-->/i;

function normalizeVersion(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/^v/i, '').trim();
}

function compareSemverVersions(a, b) {
  const parse = (v) => {
    const clean = normalizeVersion(typeof v === 'string' ? v : String(v || '')).split('-')[0];
    if (!clean) return [0, 0, 0];
    return clean.split('.').map((n) => parseInt(n, 10) || 0);
  };
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function parseIsoMs(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return Number.NaN;
  const ms = Date.parse(raw.trim());
  return Number.isFinite(ms) ? ms : Number.NaN;
}

function normalizeSha512(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  return clean ? clean : null;
}

function normalizeCommitSha(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(clean) ? clean : null;
}

function normalizeRunToken(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(Math.trunc(raw));
  }
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  return clean ? clean.slice(0, 64) : null;
}

function parseEmbeddedBuildProvenance(rawText) {
  const empty = { commitSha: null, workflowRunId: null, workflowRunAttempt: null, builtAt: null };
  if (typeof rawText !== 'string' || !rawText.trim()) return empty;
  const match = rawText.match(EMBEDDED_BUILD_META_RE);
  if (!match || !match[1]) return empty;
  try {
    const parsed = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      commitSha: normalizeCommitSha(parsed.commitSha || parsed.sha || ''),
      workflowRunId: normalizeRunToken(parsed.workflowRunId || parsed.runId || ''),
      workflowRunAttempt: normalizeRunToken(parsed.workflowRunAttempt || parsed.runAttempt || ''),
      builtAt:
        typeof parsed.builtAt === 'string' && parsed.builtAt.trim() ? parsed.builtAt.trim() : null,
    };
  } catch {
    return empty;
  }
}

function buildSignaturePayload({
  version,
  builtAt = null,
  sha512 = null,
  releaseDate = null,
  commitSha = null,
  workflowRunId = null,
  workflowRunAttempt = null,
}) {
  const sig = {
    version,
    builtAt: builtAt || null,
    sha512: normalizeSha512(sha512),
    releaseDate:
      typeof releaseDate === 'string' && releaseDate.trim() ? releaseDate.trim() : null,
  };
  const cleanCommit = normalizeCommitSha(commitSha);
  const cleanRunId = normalizeRunToken(workflowRunId);
  const cleanAttempt = normalizeRunToken(workflowRunAttempt);
  if (cleanCommit) sig.commitSha = cleanCommit;
  if (cleanRunId) sig.workflowRunId = cleanRunId;
  if (cleanAttempt) sig.workflowRunAttempt = cleanAttempt;
  return sig;
}

function compareProvenance(localMeta, remoteMeta) {
  const lSha = normalizeCommitSha(localMeta?.commitSha);
  const rSha = normalizeCommitSha(remoteMeta?.commitSha);
  const lRun = normalizeRunToken(localMeta?.workflowRunId);
  const rRun = normalizeRunToken(remoteMeta?.workflowRunId);
  const lAttempt = normalizeRunToken(localMeta?.workflowRunAttempt);
  const rAttempt = normalizeRunToken(remoteMeta?.workflowRunAttempt);

  if (lSha && rSha) {
    if (lSha !== rSha) {
      return { known: true, match: false, reason: 'commit-mismatch' };
    }
    if (lRun && rRun) {
      if (lRun !== rRun) {
        return { known: true, match: false, reason: 'workflow-run-mismatch' };
      }
      if (lAttempt && rAttempt && lAttempt !== rAttempt) {
        return { known: true, match: false, reason: 'workflow-attempt-mismatch' };
      }
      return { known: true, match: true, reason: 'commit-and-run-match' };
    }
    return { known: true, match: true, reason: 'commit-match' };
  }

  if (lRun && rRun) {
    if (lRun !== rRun) {
      return { known: true, match: false, reason: 'workflow-run-mismatch' };
    }
    if (lAttempt && rAttempt && lAttempt !== rAttempt) {
      return { known: true, match: false, reason: 'workflow-attempt-mismatch' };
    }
    return { known: true, match: true, reason: 'workflow-run-match' };
  }

  return { known: false, match: null, reason: 'provenance-unavailable' };
}

function pickPrimaryFileEntry(files, platform, arch) {
  if (!Array.isArray(files) || files.length === 0) return null;
  const validFiles = files.filter((f) => f && typeof f === 'object');
  if (validFiles.length === 0) return null;

  const getUrl = (f) => String(f.url || f.path || '').toLowerCase();

  if (platform === 'darwin') {
    const zipFiles = validFiles.filter((f) => getUrl(f).endsWith('.zip'));
    const pool = zipFiles.length > 0 ? zipFiles : validFiles;
    if (arch === 'arm64') {
      return (
        pool.find((f) => /arm64|aarch64/i.test(getUrl(f))) ||
        pool.find((f) => !/x64|intel|amd64/i.test(getUrl(f))) ||
        pool[0]
      );
    }
    return (
      pool.find((f) => /x64|intel|amd64/i.test(getUrl(f))) ||
      pool.find((f) => !/arm64|aarch64/i.test(getUrl(f))) ||
      pool[0]
    );
  }

  if (platform === 'linux') {
    const appImageFiles = validFiles.filter((f) => getUrl(f).endsWith('.appimage'));
    if (appImageFiles.length > 0) {
      return appImageFiles[0];
    }
  }

  if (platform === 'win32') {
    const exeFiles = validFiles.filter((f) => getUrl(f).endsWith('.exe'));
    if (exeFiles.length > 0) {
      return exeFiles[0];
    }
  }

  return validFiles.find((f) => normalizeSha512(f.sha512)) || validFiles[0];
}

function extractUpdateCandidateSignature(updateInfo, platform = process.platform, arch = process.arch) {
  const version = normalizeVersion(updateInfo?.version || '');
  const releaseDate =
    typeof updateInfo?.releaseDate === 'string' && updateInfo.releaseDate.trim()
      ? updateInfo.releaseDate.trim()
      : null;
  const matchedFile = pickPrimaryFileEntry(updateInfo?.files, platform, arch);
  const fileSha = normalizeSha512(matchedFile?.sha512);
  const topSha = normalizeSha512(updateInfo?.sha512);
  const sha512 = fileSha || topSha || null;

  const notesText =
    typeof updateInfo?.releaseNotes === 'string' ? updateInfo.releaseNotes : '';
  const embedded = parseEmbeddedBuildProvenance(notesText);
  const commitSha =
    normalizeCommitSha(updateInfo?.buildCommitSha || updateInfo?.commitSha || '') ||
    embedded.commitSha;
  const workflowRunId =
    normalizeRunToken(updateInfo?.workflowRunId || '') || embedded.workflowRunId;
  const workflowRunAttempt =
    normalizeRunToken(updateInfo?.workflowRunAttempt || '') || embedded.workflowRunAttempt;

  return {
    version,
    sha512,
    releaseDate,
    commitSha,
    workflowRunId,
    workflowRunAttempt,
  };
}

function extractGithubReleaseSignature(
  releasePayload,
  platform = process.platform,
  arch = process.arch,
  linuxPackageType = null
) {
  if (!releasePayload || typeof releasePayload !== 'object') {
    return {
      version: '',
      sha512: null,
      releaseDate: null,
      commitSha: null,
      workflowRunId: null,
      workflowRunAttempt: null,
    };
  }
  const version = normalizeVersion(releasePayload.tag_name || releasePayload.name || '');
  const publishedAt =
    typeof releasePayload.published_at === 'string' && releasePayload.published_at.trim()
      ? releasePayload.published_at.trim()
      : null;

  const assets = Array.isArray(releasePayload.assets) ? releasePayload.assets : [];
  let matchedAsset = null;

  if (platform === 'darwin') {
    const dmgAssets = assets.filter((a) => /\.dmg$/i.test(String(a?.name || '')));
    if (arch === 'arm64') {
      matchedAsset =
        dmgAssets.find((a) => /apple|arm64/i.test(String(a?.name || ''))) || dmgAssets[0] || null;
    } else {
      matchedAsset =
        dmgAssets.find((a) => /intel|x64/i.test(String(a?.name || ''))) || dmgAssets[0] || null;
    }
  } else if (platform === 'linux') {
    if (linuxPackageType === 'deb') {
      matchedAsset = assets.find((a) => /\.deb$/i.test(String(a?.name || ''))) || null;
    } else {
      matchedAsset = assets.find((a) => /\.appimage$/i.test(String(a?.name || ''))) || null;
    }
  } else if (platform === 'win32') {
    matchedAsset = assets.find((a) => /\.exe$/i.test(String(a?.name || ''))) || null;
  }

  let fingerprint = null;
  if (matchedAsset) {
    if (typeof matchedAsset.digest === 'string' && matchedAsset.digest.trim()) {
      fingerprint = matchedAsset.digest.trim();
    } else {
      const idPart = matchedAsset.id || matchedAsset.name || 'asset';
      const sizePart = Number(matchedAsset.size || 0);
      const updatedPart = matchedAsset.updated_at || publishedAt || '';
      fingerprint = `${idPart}:${sizePart}:${updatedPart}`;
    }
  } else if (publishedAt) {
    fingerprint = `release:${publishedAt}`;
  }

  // Provenance is read ONLY from explicit structured metadata (release body comment or explicit object),
  // NEVER assumed from releasePayload.target_commitish (which GitHub often sets to "main").
  const embedded = parseEmbeddedBuildProvenance(
    typeof releasePayload.body === 'string' ? releasePayload.body : ''
  );
  const explicitProv =
    releasePayload.buildProvenance && typeof releasePayload.buildProvenance === 'object'
      ? releasePayload.buildProvenance
      : null;
  const commitSha =
    normalizeCommitSha(explicitProv?.commitSha || '') || embedded.commitSha;
  const workflowRunId =
    normalizeRunToken(explicitProv?.workflowRunId || '') || embedded.workflowRunId;
  const workflowRunAttempt =
    normalizeRunToken(explicitProv?.workflowRunAttempt || '') || embedded.workflowRunAttempt;

  return {
    version,
    sha512: fingerprint,
    releaseDate: matchedAsset?.updated_at || publishedAt,
    commitSha,
    workflowRunId,
    workflowRunAttempt,
  };
}

function evaluateUpdateAvailability({
  currentVersion,
  currentBuiltAt = null,
  currentCommitSha = null,
  currentWorkflowRunId = null,
  currentWorkflowRunAttempt = null,
  installedSignature = null,
  remoteVersion,
  remoteSha512 = null,
  remoteReleaseDate = null,
  remoteCommitSha = null,
  remoteWorkflowRunId = null,
  remoteWorkflowRunAttempt = null,
  allowDowngrade = true,
  allowSameVersion = true,
  // Kept accepted for backward caller signature compatibility; NEVER used for false same-version timing triggers
  sameBuildGraceMs: _sameBuildGraceMs = DEFAULT_SAME_BUILD_CI_WINDOW_MS,
}) {
  const currVer = normalizeVersion(currentVersion);
  const remVer = normalizeVersion(remoteVersion);
  if (!remVer) {
    return {
      updateAvailable: false,
      reason: 'invalid-version',
      updateType: null,
      adoptSignature: null,
    };
  }

  const cmp = compareSemverVersions(remVer, currVer);
  if (cmp > 0) {
    return {
      updateAvailable: true,
      reason: 'upgrade',
      updateType: 'upgrade',
      adoptSignature: null,
    };
  }

  if (cmp < 0) {
    if (!allowDowngrade) {
      return {
        updateAvailable: false,
        reason: 'downgrade-disabled',
        updateType: null,
        adoptSignature: null,
      };
    }
    return {
      updateAvailable: true,
      reason: 'downgrade',
      updateType: 'downgrade',
      adoptSignature: null,
    };
  }

  // Same version (e.g. 1.0.0 -> 1.0.0)
  if (!allowSameVersion) {
    return {
      updateAvailable: false,
      reason: 'same-version-disabled',
      updateType: null,
      adoptSignature: null,
    };
  }

  const cleanRemoteSha = normalizeSha512(remoteSha512);
  const cleanRemoteDate =
    typeof remoteReleaseDate === 'string' && remoteReleaseDate.trim()
      ? remoteReleaseDate.trim()
      : null;

  const localProv = {
    commitSha: normalizeCommitSha(currentCommitSha),
    workflowRunId: normalizeRunToken(currentWorkflowRunId),
    workflowRunAttempt: normalizeRunToken(currentWorkflowRunAttempt),
  };
  const remoteProv = {
    commitSha: normalizeCommitSha(remoteCommitSha),
    workflowRunId: normalizeRunToken(remoteWorkflowRunId),
    workflowRunAttempt: normalizeRunToken(remoteWorkflowRunAttempt),
  };

  const sigMatchesCurrentInstall =
    installedSignature &&
    typeof installedSignature === 'object' &&
    normalizeVersion(installedSignature.version) === currVer &&
    (!currentBuiltAt ||
      !installedSignature.builtAt ||
      installedSignature.builtAt === currentBuiltAt) &&
    (!localProv.commitSha ||
      !installedSignature.commitSha ||
      normalizeCommitSha(installedSignature.commitSha) === localProv.commitSha) &&
    (!localProv.workflowRunId ||
      !installedSignature.workflowRunId ||
      normalizeRunToken(installedSignature.workflowRunId) === localProv.workflowRunId);

  if (sigMatchesCurrentInstall) {
    // 1. Check deterministic provenance against previously adopted/installed signature or local bundle provenance
    const sigProv = {
      commitSha: localProv.commitSha || normalizeCommitSha(installedSignature.commitSha),
      workflowRunId: localProv.workflowRunId || normalizeRunToken(installedSignature.workflowRunId),
      workflowRunAttempt:
        localProv.workflowRunAttempt || normalizeRunToken(installedSignature.workflowRunAttempt),
    };
    const provCmp = compareProvenance(sigProv, remoteProv);
    if (provCmp.known) {
      if (!provCmp.match) {
        return {
          updateAvailable: true,
          reason: 'same-version',
          updateType: 'same-version',
          adoptSignature: null,
        };
      }
      const cleanInstalledSha = normalizeSha512(installedSignature.sha512);
      if (cleanRemoteSha && cleanInstalledSha && cleanRemoteSha !== cleanInstalledSha) {
        return {
          updateAvailable: true,
          reason: 'same-version',
          updateType: 'same-version',
          adoptSignature: null,
        };
      }
      return {
        updateAvailable: false,
        reason: 'same-build',
        updateType: null,
        adoptSignature: null,
      };
    }

    // 2. Compare installer cryptographic hash (sha512 / asset digest)
    const cleanInstalledSha = normalizeSha512(installedSignature.sha512);
    if (cleanRemoteSha && cleanInstalledSha) {
      if (cleanRemoteSha !== cleanInstalledSha) {
        return {
          updateAvailable: true,
          reason: 'same-version',
          updateType: 'same-version',
          adoptSignature: null,
        };
      }
      return {
        updateAvailable: false,
        reason: 'same-build',
        updateType: null,
        adoptSignature: null,
      };
    }

    // 3. Compare release timestamps ONLY when neither provenance nor sha512 exists on both sides
    const remoteMs = parseIsoMs(cleanRemoteDate);
    const installedMs = parseIsoMs(installedSignature.releaseDate);
    if (Number.isFinite(remoteMs) && Number.isFinite(installedMs)) {
      if (remoteMs > installedMs + 1000) {
        return {
          updateAvailable: true,
          reason: 'same-version',
          updateType: 'same-version',
          adoptSignature: null,
        };
      }
      return {
        updateAvailable: false,
        reason: 'same-build',
        updateType: null,
        adoptSignature: null,
      };
    }

    if (cleanRemoteSha || cleanRemoteDate || remoteProv.commitSha || remoteProv.workflowRunId) {
      return {
        updateAvailable: false,
        reason: 'adopted-initial-build',
        updateType: null,
        adoptSignature: buildSignaturePayload({
          version: currVer,
          builtAt: currentBuiltAt || installedSignature.builtAt || null,
          sha512: cleanRemoteSha,
          releaseDate: cleanRemoteDate,
          commitSha: remoteProv.commitSha || sigProv.commitSha,
          workflowRunId: remoteProv.workflowRunId || sigProv.workflowRunId,
          workflowRunAttempt: remoteProv.workflowRunAttempt || sigProv.workflowRunAttempt,
        }),
      };
    }

    return {
      updateAvailable: false,
      reason: 'same-build',
      updateType: null,
      adoptSignature: null,
    };
  }

  // First evaluation of this running binary (installedSignature missing or belonged to prior build):
  // Use deterministic build provenance (commitSha / workflowRunId / workflowRunAttempt), NEVER CI build duration heuristics.
  const freshProvCmp = compareProvenance(localProv, remoteProv);
  if (freshProvCmp.known && !freshProvCmp.match) {
    return {
      updateAvailable: true,
      reason: 'same-version',
      updateType: 'same-version',
      adoptSignature: null,
    };
  }

  return {
    updateAvailable: false,
    reason: 'adopted-initial-build',
    updateType: null,
    adoptSignature: buildSignaturePayload({
      version: currVer,
      builtAt: currentBuiltAt || null,
      sha512: cleanRemoteSha,
      releaseDate: cleanRemoteDate,
      commitSha: localProv.commitSha || remoteProv.commitSha,
      workflowRunId: localProv.workflowRunId || remoteProv.workflowRunId,
      workflowRunAttempt: localProv.workflowRunAttempt || remoteProv.workflowRunAttempt,
    }),
  };
}

function reconcileStartupUpdateState({
  settings,
  currentVersion,
  currentBuiltAt = null,
  currentCommitSha = null,
  currentWorkflowRunId = null,
  currentWorkflowRunAttempt = null,
  resetEpoch = UPDATE_HISTORY_RESET_EPOCH,
}) {
  const src = settings && typeof settings === 'object' ? settings : {};
  const nextSettings = { ...src };
  const currVer = normalizeVersion(currentVersion);
  const currCommit = normalizeCommitSha(currentCommitSha);
  const currRunId = normalizeRunToken(currentWorkflowRunId);
  const currAttempt = normalizeRunToken(currentWorkflowRunAttempt);
  let changed = false;
  let shouldClearCaches = false;
  let justUpdatedSameVersion = false;
  let previousPreResetVersion = null;

  // 1. Reconcile pending in-app update install
  const pending = src.pendingUpdateInstall;
  if (pending && typeof pending === 'object') {
    const pendingVer = normalizeVersion(pending.version || '');
    const buildChanged =
      !pending.previousBuiltAt ||
      !currentBuiltAt ||
      currentBuiltAt !== pending.previousBuiltAt ||
      (pending.commitSha && currCommit && normalizeCommitSha(pending.commitSha) === currCommit && currCommit !== normalizeCommitSha(pending.previousCommitSha)) ||
      (pending.workflowRunId && currRunId && normalizeRunToken(pending.workflowRunId) === currRunId && currRunId !== normalizeRunToken(pending.previousWorkflowRunId));

    if (pendingVer === currVer && buildChanged) {
      nextSettings.installedReleaseSignature = buildSignaturePayload({
        version: currVer,
        builtAt: currentBuiltAt || null,
        sha512: normalizeSha512(pending.sha512),
        releaseDate:
          typeof pending.releaseDate === 'string' && pending.releaseDate.trim()
            ? pending.releaseDate.trim()
            : null,
        commitSha: currCommit || pending.commitSha || null,
        workflowRunId: currRunId || pending.workflowRunId || null,
        workflowRunAttempt: currAttempt || pending.workflowRunAttempt || null,
      });
      if (normalizeVersion(pending.previousVersion || '') === currVer) {
        justUpdatedSameVersion = true;
        nextSettings.justUpdatedBuildNotice = true;
      }
      delete nextSettings.pendingUpdateInstall;
      changed = true;
      shouldClearCaches = true;
    } else if (pendingVer && pendingVer !== currVer && buildChanged) {
      // User switched to a different version manually instead of the pending installer
      delete nextSettings.pendingUpdateInstall;
      changed = true;
    }
  }

  // 2. Drop installedReleaseSignature if this running binary does not match it
  const existingSig = nextSettings.installedReleaseSignature;
  if (existingSig && typeof existingSig === 'object') {
    const sigVer = normalizeVersion(existingSig.version || '');
    const sigBuildMismatch =
      (currentBuiltAt && existingSig.builtAt && existingSig.builtAt !== currentBuiltAt) ||
      (currCommit && existingSig.commitSha && normalizeCommitSha(existingSig.commitSha) !== currCommit) ||
      (currRunId && existingSig.workflowRunId && normalizeRunToken(existingSig.workflowRunId) !== currRunId);
    if (sigVer !== currVer || sigBuildMismatch) {
      delete nextSettings.installedReleaseSignature;
      changed = true;
    }
  }

  // 3. Epoch reset & pre-reset rollback cleanup (e.g. users returning from v1.0.15 -> v1.0.0)
  const storedLastSeen = normalizeVersion(src.lastSeenVersion || '');
  const storedLastOnboarded = normalizeVersion(src.lastOnboardedVersion || '');

  if (storedLastSeen && compareSemverVersions(storedLastSeen, currVer) > 0) {
    previousPreResetVersion = storedLastSeen;
    shouldClearCaches = true;
  }
  if (storedLastOnboarded && compareSemverVersions(storedLastOnboarded, currVer) > 0) {
    if (!previousPreResetVersion) {
      previousPreResetVersion = storedLastOnboarded;
    }
    nextSettings.lastOnboardedVersion = currVer;
    shouldClearCaches = true;
    changed = true;
  }

  if (src.updateHistoryEpoch !== resetEpoch) {
    nextSettings.updateHistoryEpoch = resetEpoch;
    shouldClearCaches = true;
    changed = true;
  }

  if (nextSettings.justUpdatedBuildNotice) {
    justUpdatedSameVersion = true;
  }

  return {
    nextSettings,
    changed,
    shouldClearCaches,
    justUpdatedSameVersion,
    previousPreResetVersion,
  };
}

module.exports = {
  UPDATE_HISTORY_RESET_EPOCH,
  DEFAULT_SAME_BUILD_CI_WINDOW_MS,
  normalizeVersion,
  compareSemverVersions,
  parseEmbeddedBuildProvenance,
  extractUpdateCandidateSignature,
  extractGithubReleaseSignature,
  evaluateUpdateAvailability,
  reconcileStartupUpdateState,
};
