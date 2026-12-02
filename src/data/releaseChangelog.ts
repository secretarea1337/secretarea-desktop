import type { AppLanguage } from '../services/launcherSettings';
import type { DesktopReleaseHistoryEntry } from '../services/desktopUpdater';

export type ChangelogCategory = 'feature' | 'improvement' | 'fix';

export interface ReleaseNoteItem {
  category: ChangelogCategory;
  title: string;
  description: string;
}

export interface ReleaseChangelogEntry {
  version: string;
  releaseTitle: string;
  summary: string;
  publishedAt?: string | null;
  htmlUrl?: string | null;
  source?: 'github' | 'local';
  items: ReleaseNoteItem[];
}

const LOCAL_CHANGELOG: Record<string, Record<AppLanguage, ReleaseChangelogEntry>> = {
  '1.0.0': {
    en: {
      version: '1.0.0',
      releaseTitle: 'SecretArea Desktop v1.0.0',
      summary:
        'Clean baseline desktop release of SecretArea featuring live catalog sync, multi-mirror downloads, Hardware Monitor, and automatic in-app updates.',
      publishedAt: null,
      items: [
        {
          category: 'feature',
          title: 'Unified Game & Repack Catalog',
          description:
            'Live synchronization across catalog tabs for Games, Hypervisor, SteamTools, PS5, Tools, Savegames, Upcoming releases, and Studios.',
        },
        {
          category: 'feature',
          title: 'Desktop Download Manager & Mirror Aggregation',
          description:
            'Built-in Electron download queue supporting direct links, MediaFire, Mega archives, Torrent/Magnet files, and system tray minimization.',
        },
        {
          category: 'feature',
          title: 'Cross-Platform Hardware Monitor & Auto-Updater',
          description:
            'Real-time hardware telemetry, localized UI (English, French, Spanish, Arabic RTL), and automatic GitHub Releases updates.',
        },
      ],
    },
    fr: {
      version: '1.0.0',
      releaseTitle: 'SecretArea Desktop v1.0.0',
      summary:
        'Version de base officielle de SecretArea avec synchronisation du catalogue en direct, téléchargements multi-miroirs, moniteur matériel et mises à jour automatiques.',
      publishedAt: null,
      items: [
        {
          category: 'feature',
          title: 'Catalogue unifié jeux & repacks',
          description:
            'Synchronisation en direct des onglets Jeux, Hypervisor, SteamTools, PS5, Outils, Sauvegardes, À venir et Studios.',
        },
        {
          category: 'feature',
          title: 'Gestionnaire de téléchargement multi-miroirs',
          description:
            'File d’attente Electron pour liens directs, MediaFire, Mega, torrents/magnets et réduction dans la zone de notification.',
        },
        {
          category: 'feature',
          title: 'Moniteur matériel & mises à jour automatiques',
          description:
            'Télémétrie matérielle en temps réel, interface en 4 langues et mises à jour automatiques via GitHub Releases.',
        },
      ],
    },
    es: {
      version: '1.0.0',
      releaseTitle: 'SecretArea Desktop v1.0.0',
      summary:
        'Lanzamiento base oficial de SecretArea con sincronización de catálogo en vivo, descargas multimirror, monitor de hardware y actualizaciones automáticas.',
      publishedAt: null,
      items: [
        {
          category: 'feature',
          title: 'Catálogo unificado de juegos y repacks',
          description:
            'Conexión en vivo del catálogo para Juegos, Hypervisor, SteamTools, PS5, Herramientas, Partidas, Próximos y Estudios.',
        },
        {
          category: 'feature',
          title: 'Gestor de descargas y múltiples servidores',
          description:
            'Cola nativa en Electron compatible con enlaces directos, MediaFire, Mega, Torrents/Magnet y bandeja del sistema.',
        },
        {
          category: 'feature',
          title: 'Monitor de hardware y actualizador automático',
          description:
            'Telemetría de hardware en tiempo real, 4 idiomas completos y actualizaciones automáticas vía GitHub Releases.',
        },
      ],
    },
    ar: {
      version: '1.0.0',
      releaseTitle: 'SecretArea Desktop v1.0.0',
      summary:
        'الإصدار الأساسي الجديد من SecretArea مع مزامنة الكتالوج المباشرة، ومدير تنزيل متعدد المصادر، ومراقبة العتاد والتحديث التلقائي.',
      publishedAt: null,
      items: [
        {
          category: 'feature',
          title: 'كتالوج موحد للألعاب والأدوات',
          description:
            'مزامنة حية لتبويبات الألعاب وHypervisor وSteamTools وPS5 والأدوات والتخزينات والألعاب القادمة والاستوديوهات.',
        },
        {
          category: 'feature',
          title: 'مدير تنزيل مدمج متعدد المصادر',
          description:
            'دعم الروابط المباشرة وMediaFire وMega وملفات التورنت وروابط Magnet مع التصغير لشريط النظام.',
        },
        {
          category: 'feature',
          title: 'مراقب العتاد والتحديث التلقائي عبر GitHub',
          description:
            'قراءة مباشرة لحالة المعالج والبطاقة الرسومية مع دعم 4 لغات والتحديث التلقائي داخل التطبيق.',
        },
      ],
    },
  },
};

export function compareReleaseVersions(a: string, b: string): number {
  const pa = a
    .replace(/^v/i, '')
    .trim()
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = b
    .replace(/^v/i, '')
    .trim()
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function inferCategoryFromText(text: string): ChangelogCategory {
  const lower = text.toLowerCase();
  if (
    lower.includes('fix') ||
    lower.includes('bug') ||
    lower.includes('resolve') ||
    lower.includes('patch') ||
    lower.includes('إصلاح')
  ) {
    return 'fix';
  }
  if (
    lower.includes('improv') ||
    lower.includes('updat') ||
    lower.includes('enhanc') ||
    lower.includes('optim') ||
    lower.includes('تحسين')
  ) {
    return 'improvement';
  }
  return 'feature';
}

export function parseGithubReleaseNotes(
  version: string,
  language: AppLanguage,
  releaseName?: string | null,
  rawNotes?: string | null,
  publishedAt?: string | null,
  htmlUrl?: string | null
): ReleaseChangelogEntry {
  const cleanVer = version.replace(/^v/i, '').trim() || '1.0.0';
  const localVersionEntry = LOCAL_CHANGELOG[cleanVer]?.[language] || LOCAL_CHANGELOG[cleanVer]?.en;

  if (!rawNotes || !rawNotes.trim()) {
    if (localVersionEntry) {
      return {
        ...localVersionEntry,
        publishedAt: publishedAt || localVersionEntry.publishedAt || null,
        htmlUrl: htmlUrl || null,
        source: htmlUrl ? 'github' : 'local',
      };
    }
    return createGenericVersionEntry(cleanVer, language, releaseName, publishedAt, htmlUrl);
  }

  const lines = rawNotes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const items: ReleaseNoteItem[] = [];
  let activeCategory: ChangelogCategory = 'feature';

  for (const line of lines) {
    if (/^#{1,4}\s+/.test(line)) {
      activeCategory = inferCategoryFromText(line);
      continue;
    }

    const bulletMatch = line.match(/^(?:[-*•+]|\d+\.)\s+(.+)$/);
    const cleanText = (bulletMatch ? bulletMatch[1] : line)
      .replace(/\*\*/g, '')
      .replace(/`/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\s+by\s+@[A-Za-z0-9_-]+\s+in\s+https?:\/\/\S+$/i, '')
      .replace(/\s+in\s+https?:\/\/\S+$/i, '')
      .trim();

    if (!cleanText || cleanText.length < 4) continue;
    if (/^(full changelog:|new contributors|.*made their first contribution)/i.test(cleanText)) {
      continue;
    }

    const colonIdx = cleanText.indexOf(':');
    const title =
      colonIdx > 2 && colonIdx < 48
        ? cleanText.slice(0, colonIdx).trim()
        : cleanText.slice(0, 68).trim();
    const description =
      colonIdx > 2 && colonIdx < 48
        ? cleanText.slice(colonIdx + 1).trim()
        : '';

    items.push({
      category: inferCategoryFromText(`${activeCategory} ${cleanText}`),
      title,
      description: description || cleanText,
    });

    if (items.length >= 12) break;
  }

  if (items.length === 0) {
    return (
      (localVersionEntry && {
        ...localVersionEntry,
        publishedAt: publishedAt || localVersionEntry.publishedAt || null,
        htmlUrl: htmlUrl || null,
        source: htmlUrl ? 'github' : 'local',
      }) || createGenericVersionEntry(cleanVer, language, releaseName, publishedAt, htmlUrl)
    );
  }

  const fallbackSummary =
    localVersionEntry?.summary ||
    (language === 'fr'
      ? `Nouveautés et améliorations incluses dans SecretArea v${cleanVer}.`
      : language === 'es'
      ? `Novedades y mejoras incluidas en SecretArea v${cleanVer}.`
      : language === 'ar'
      ? `أبرز الإضافات والتحسينات الجديدة في SecretArea v${cleanVer}.`
      : `Highlights, new features, and fixes included in SecretArea v${cleanVer}.`);

  return {
    version: cleanVer,
    releaseTitle: releaseName?.trim() || localVersionEntry?.releaseTitle || `SecretArea v${cleanVer}`,
    summary: fallbackSummary,
    publishedAt: publishedAt || localVersionEntry?.publishedAt || null,
    htmlUrl: htmlUrl || null,
    source: htmlUrl ? 'github' : 'local',
    items,
  };
}

export interface ReleaseStatusClassification {
  isInstalled: boolean;
  isInDevelopment: boolean;
  isUpdateAvailable: boolean;
  isLatestPublished: boolean;
  isPrevious: boolean;
}

export function getReleaseCategoryCounts(items: ReleaseNoteItem[]): {
  feature: number;
  improvement: number;
  fix: number;
} {
  let feature = 0;
  let improvement = 0;
  let fix = 0;
  for (const item of items) {
    if (item.category === 'fix') fix += 1;
    else if (item.category === 'improvement') improvement += 1;
    else feature += 1;
  }
  return { feature, improvement, fix };
}

export function classifyReleaseStatus({
  release,
  currentVersion,
  latestPublishedVersion,
  isDevMode = false,
  isUpdateAvailableOverride = false,
}: {
  release: ReleaseChangelogEntry;
  currentVersion: string;
  latestPublishedVersion: string | null;
  isDevMode?: boolean;
  isUpdateAvailableOverride?: boolean;
}): ReleaseStatusClassification {
  const cmpCurrent = compareReleaseVersions(release.version, currentVersion);
  const isPublished = release.source === 'github';
  const isInstalled = cmpCurrent === 0;
  const isUpdateAvailable = isUpdateAvailableOverride || (cmpCurrent > 0 && isPublished);
  const isInDevelopment =
    !isUpdateAvailable &&
    ((cmpCurrent > 0 && !isPublished) || (isInstalled && isDevMode && !isPublished));
  const isLatestPublished =
    latestPublishedVersion !== null &&
    compareReleaseVersions(release.version, latestPublishedVersion) === 0;
  const isPrevious = cmpCurrent < 0 && !isUpdateAvailable;

  return {
    isInstalled,
    isInDevelopment,
    isUpdateAvailable,
    isLatestPublished,
    isPrevious,
  };
}

export function buildMergedReleaseHistory({
  language,
  remoteReleases = [],
  currentVersion,
}: {
  language: AppLanguage;
  remoteReleases?: DesktopReleaseHistoryEntry[];
  currentVersion?: string;
}): ReleaseChangelogEntry[] {
  const byVersion = new Map<string, ReleaseChangelogEntry>();

  // Seed with clean v1.0.0 baseline entry
  for (const ver of Object.keys(LOCAL_CHANGELOG)) {
    const entry = LOCAL_CHANGELOG[ver]?.[language] || LOCAL_CHANGELOG[ver]?.en;
    if (entry) {
      byVersion.set(ver, {
        ...entry,
        source: 'local',
      });
    }
  }

  // Merge/override with live GitHub Releases entries when available
  for (const rel of remoteReleases) {
    const cleanVer = String(rel.version || '').replace(/^v/i, '').trim();
    if (!cleanVer) continue;
    const rawNotes = typeof rel.notes === 'string' ? rel.notes.trim() : '';
    const hasGithubNotes = rawNotes.length > 0;
    const isAutoGeneratedStub =
      /^##\s*What's Changed/im.test(rawNotes) || /^(\*\*Full Changelog\*\*:)/im.test(rawNotes);
    const localExisting = LOCAL_CHANGELOG[cleanVer]?.[language] || LOCAL_CHANGELOG[cleanVer]?.en;
    const parsed = parseGithubReleaseNotes(
      cleanVer,
      language,
      rel.releaseName,
      rel.notes,
      rel.publishedAt,
      rel.htmlUrl
    );
    const useLocalCuratedNotes =
      Boolean(localExisting) && (!hasGithubNotes || (isAutoGeneratedStub && localExisting!.items.length > 0));
    byVersion.set(cleanVer, {
      ...(useLocalCuratedNotes && localExisting ? localExisting : parsed),
      publishedAt: rel.publishedAt || localExisting?.publishedAt || parsed.publishedAt || null,
      htmlUrl: rel.htmlUrl || parsed.htmlUrl || null,
      source: rel.source === 'github' ? 'github' : parsed.source || 'local',
    });
  }

  // Ensure the active running version is always represented even if package.json was bumped ahead of LOCAL_CHANGELOG
  const cleanCurrent = (currentVersion || '').replace(/^v/i, '').trim();
  if (cleanCurrent && !byVersion.has(cleanCurrent)) {
    byVersion.set(
      cleanCurrent,
      createGenericVersionEntry(cleanCurrent, language, `SecretArea v${cleanCurrent}`, null, null)
    );
  }

  return Array.from(byVersion.values()).sort((a, b) =>
    compareReleaseVersions(b.version, a.version)
  );
}

export async function fetchPublicReleaseHistory(): Promise<DesktopReleaseHistoryEntry[]> {
  try {
    const res = await fetch(
      'https://api.github.com/repos/secretarea1337/secretarea-desktop/releases?per_page=25',
      {
        headers: {
          Accept: 'application/vnd.github+json',
        },
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(data)) return [];
    return data
      .filter((rel) => rel && !rel.draft)
      .map((rel) => {
        const rawTag = String(rel.tag_name || rel.name || '').trim();
        const version = rawTag.replace(/^v/i, '').trim();
        const rawBody = typeof rel.body === 'string' ? rel.body.trim() : '';
        return {
          version,
          tagName: rawTag || (version ? `v${version}` : ''),
          releaseName:
            typeof rel.name === 'string' && rel.name.trim()
              ? rel.name.trim()
              : `SecretArea v${version}`,
          notes: rawBody,
          publishedAt: typeof rel.published_at === 'string' ? rel.published_at : null,
          htmlUrl:
            typeof rel.html_url === 'string' && /^https:\/\/github\.com\//i.test(rel.html_url)
              ? rel.html_url
              : null,
          prerelease: Boolean(rel.prerelease),
          source: 'github' as const,
        };
      })
      .filter((entry) => Boolean(entry.version));
  } catch {
    return [];
  }
}

function createGenericVersionEntry(
  version: string,
  language: AppLanguage,
  releaseName?: string | null,
  publishedAt?: string | null,
  htmlUrl?: string | null
): ReleaseChangelogEntry {
  const localized =
    language === 'fr'
      ? {
          summary: `Version SecretArea v${version} installée avec les dernières améliorations et correctifs de stabilité.`,
          items: [
            {
              category: 'improvement' as const,
              title: `Nouveautés de SecretArea v${version}`,
              description:
                'Cette version inclut les dernières optimisations de performance, mises à jour du lanceur et corrections publiées sur GitHub Releases.',
            },
          ],
        }
      : language === 'es'
      ? {
          summary: `SecretArea v${version} instalado con las últimas mejoras y correcciones de estabilidad.`,
          items: [
            {
              category: 'improvement' as const,
              title: `Cambios de SecretArea v${version}`,
              description:
                'Esta compilación incluye las mejoras de rendimiento, actualizaciones del lanzador y correcciones publicadas en GitHub Releases.',
            },
          ],
        }
      : language === 'ar'
      ? {
          summary: `تم تثبيت SecretArea v${version} مع أحدث تحسينات الأداء وإصلاحات الاستقرار.`,
          items: [
            {
              category: 'improvement' as const,
              title: `تحديثات SecretArea v${version}`,
              description:
                'يتضمن هذا الإصدار أحدث تحسينات الأداء وتحديثات المشغّل وإصلاحات الاستقرار المنشورة في GitHub Releases.',
            },
          ],
        }
      : {
          summary: `SecretArea v${version} installed with the latest launcher improvements and stability updates.`,
          items: [
            {
              category: 'improvement' as const,
              title: `SecretArea v${version} Release Updates`,
              description:
                'Includes the latest launcher refinements, performance updates, and stability fixes synced from GitHub Releases.',
            },
          ],
        };

  return {
    version,
    releaseTitle: releaseName?.trim() || `SecretArea v${version}`,
    summary: localized.summary,
    publishedAt: publishedAt || null,
    htmlUrl: htmlUrl || null,
    source: htmlUrl ? 'github' : 'local',
    items: localized.items,
  };
}
