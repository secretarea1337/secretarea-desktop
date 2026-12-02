const UPDATE_HISTORY_RESET_EPOCH = '2026-12-01-reset-v1.0.0';
const DEFAULT_SAME_BUILD_CI_WINDOW_MS = 20 * 60 * 1000;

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

  return {
    version,
    sha512,
    releaseDate,
  };
}

function extractGithubReleaseSignature(
  releasePayload,
  platform = process.platform,
  arch = process.arch,
  linuxPackageType = null
) {
  if (!releasePayload || typeof releasePayload !== 'object') {
    return { version: '', sha512: null, releaseDate: null };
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

  return {
    version,
    sha512: fingerprint,
    releaseDate: matchedAsset?.updated_at || publishedAt,
  };
}

function evaluateUpdateAvailability({
  currentVersion,
  currentBuiltAt = null,
  installedSignature = null,
  remoteVersion,
  remoteSha512 = null,
  remoteReleaseDate = null,
  allowDowngrade = true,
  allowSameVersion = true,
  sameBuildGraceMs = DEFAULT_SAME_BUILD_CI_WINDOW_MS,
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

  // Same version (e.g. 1.0.0 -> 1.0.0 republished build)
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

  const sigMatchesCurrentInstall =
    installedSignature &&
    typeof installedSignature === 'object' &&
    normalizeVersion(installedSignature.version) === currVer &&
    (!currentBuiltAt ||
      !installedSignature.builtAt ||
      installedSignature.builtAt === currentBuiltAt);

  if (sigMatchesCurrentInstall) {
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

    // Backfill sha512/releaseDate if previous signature lacked them
    if (cleanRemoteSha || cleanRemoteDate) {
      return {
        updateAvailable: false,
        reason: 'adopted-initial-build',
        updateType: null,
        adoptSignature: {
          version: currVer,
          builtAt: currentBuiltAt || installedSignature.builtAt || null,
          sha512: cleanRemoteSha,
          releaseDate: cleanRemoteDate,
        },
      };
    }

    return {
      updateAvailable: false,
      reason: 'same-build',
      updateType: null,
      adoptSignature: null,
    };
  }

  // First time evaluating this installed build: distinguish same CI build from a later republish.
  const builtMs = parseIsoMs(currentBuiltAt);
  const remoteMs = parseIsoMs(cleanRemoteDate);

  if (Number.isFinite(builtMs) && Number.isFinite(remoteMs)) {
    if (remoteMs - builtMs > sameBuildGraceMs) {
      return {
        updateAvailable: true,
        reason: 'same-version',
        updateType: 'same-version',
        adoptSignature: null,
      };
    }
  }

  return {
    updateAvailable: false,
    reason: 'adopted-initial-build',
    updateType: null,
    adoptSignature: {
      version: currVer,
      builtAt: currentBuiltAt || null,
      sha512: cleanRemoteSha,
      releaseDate: cleanRemoteDate,
    },
  };
}

function reconcileStartupUpdateState({
  settings,
  currentVersion,
  currentBuiltAt = null,
  resetEpoch = UPDATE_HISTORY_RESET_EPOCH,
}) {
  const src = settings && typeof settings === 'object' ? settings : {};
  const nextSettings = { ...src };
  const currVer = normalizeVersion(currentVersion);
  let changed = false;
  let shouldClearCaches = false;
  let justUpdatedSameVersion = false;
  let previousPreResetVersion = null;

  // 1. Reconcile pending in-app update install
  const pending = src.pendingUpdateInstall;
  if (pending && typeof pending === 'object') {
    const pendingVer = normalizeVersion(pending.version || '');
    const buildChanged =
      !pending.previousBuiltAt || !currentBuiltAt || currentBuiltAt !== pending.previousBuiltAt;

    if (pendingVer === currVer && buildChanged) {
      nextSettings.installedReleaseSignature = {
        version: currVer,
        builtAt: currentBuiltAt || null,
        sha512: normalizeSha512(pending.sha512),
        releaseDate:
          typeof pending.releaseDate === 'string' && pending.releaseDate.trim()
            ? pending.releaseDate.trim()
            : null,
      };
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
      currentBuiltAt && existingSig.builtAt && existingSig.builtAt !== currentBuiltAt;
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
  extractUpdateCandidateSignature,
  extractGithubReleaseSignature,
  evaluateUpdateAvailability,
  reconcileStartupUpdateState,
};
