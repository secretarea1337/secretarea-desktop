import type { GameItem, RequirementTier } from '../types';
import { inferOsPlatformFromName, type SystemHardwareSpecs } from './systemSpecs';

export type ComponentStatus = 'pass' | 'fail' | 'unknown';
export type OverallCanRunStatus = 'can-run' | 'minimum-only' | 'cannot-run' | 'unknown';
export type CompatibilityTierStatus =
  | 'recommended'
  | 'minimum-only'
  | 'cannot-run'
  | 'insufficient-data';

export type CheckRowKey = 'os' | 'gpu' | 'cpu' | 'ram' | 'space';

export interface RequirementCheckRow {
  key: CheckRowKey;
  label: string;
  requiredText: string;
  userText: string;
  status: ComponentStatus;
  deltaPercent: number | null;
  statusText: string;
  reason?: string;
}

export interface CanRunEvaluation {
  status: OverallCanRunStatus;
  tierStatus: CompatibilityTierStatus;
  evaluatedTier: 'recommended' | 'minimum' | 'none';
  meetsRecommended: boolean;
  meetsMinimum: boolean;
  headline: string;
  shortBadge: string;
  summaryText: string;
  weakComponents: CheckRowKey[];
  weakLabels: string[];
  rows: RequirementCheckRow[];
  hasRequirements: boolean;
  hasRecommendedTier: boolean;
  hasMinimumTier: boolean;
}

// Approximate relative gaming/compute performance scores (higher = stronger)
const GPU_SCORE_TABLE: [RegExp, number][] = [
  // Legacy & Integrated
  [/radeon\s*hd\s*3\d{3}/i, 6],
  [/radeon\s*hd\s*4\d{3}/i, 10],
  [/(?:radeon\s*)?hd\s*5[5-9]\d{2}|(?:radeon\s*)?hd\s*5\d{3}/i, 14],
  [/(?:radeon\s*)?hd\s*6[5-9]\d{2}|(?:radeon\s*)?hd\s*6\d{3}/i, 18],
  [/(?:radeon\s*)?hd\s*7[789]\d{2}|radeon\s*hd\s*7000|radeon\s*hd\s*8\d{3}/i, 28],
  [/r7\s*2\d{2}|r7\s*3\d{2}/i, 24],
  [/r9\s*270|r9\s*280/i, 42],
  [/r9\s*290\s*x|r9\s*390\s*x/i, 58],
  [/r9\s*290|r9\s*380|r9\s*390/i, 52],
  [/9800\s*gt|8800\s*gt|geforce\s*6\s*series|1300\s*xt/i, 8],
  [/gt\s*6\d{2}|gtx\s*600\s*series/i, 14],
  [/gt\s*710|gt\s*730/i, 11],
  [/gt\s*1030/i, 24],
  [/940m|950m|960m/i, 24],
  [/intel\s*(?:hd|uhd)\s*graphics\s*(?:4\d{3}|5\d{3})/i, 16],
  [/intel\s*(?:hd|uhd)\s*(?:graphics\s*)?(?:5\d{2}|6\d{2}|5200)/i, 14],
  [/intel\s*(?:hd|uhd)\s*graphics\s*7\d{2}/i, 20],
  [/intel\s*(?:hd|uhd)\s*graphics/i, 15],
  [/iris\s*(?:plus|xe)/i, 30],
  [/vega\s*(?:6|7|8|10|11)/i, 26],
  [/radeon\s*(?:660m|760m)/i, 38],
  [/radeon\s*(?:680m|780m|880m|890m)/i, 54],

  // NVIDIA GeForce GTX
  [/gtx\s*2[689]0/i, 14],
  [/gtx\s*4[678]0|gtx\s*5[56789]0/i, 22],
  [/gtx\s*650/i, 24],
  [/gtx\s*660/i, 30],
  [/gtx\s*670|gtx\s*680/i, 40],
  [/gtx\s*750\s*ti/i, 32],
  [/gtx\s*750/i, 26],
  [/gtx\s*760/i, 38],
  [/gtx\s*770|gtx\s*780(?:\s*ti)?/i, 52],
  [/gtx\s*950/i, 38],
  [/gtx\s*960/i, 46],
  [/gtx\s*970/i, 66],
  [/gtx\s*980\s*ti/i, 88],
  [/gtx\s*980/i, 76],
  [/gtx\s*1050\s*ti/i, 52],
  [/gtx\s*1050/i, 42],
  [/gtx\s*1060/i, 72],
  [/gtx\s*1070\s*ti/i, 108],
  [/gtx\s*1070/i, 96],
  [/gtx\s*1080\s*ti/i, 134],
  [/gtx\s*1080/i, 118],
  [/gtx\s*1630/i, 44],
  [/gtx\s*1650\s*super/i, 74],
  [/gtx\s*1650/i, 60],
  [/gtx\s*1660\s*(?:super|ti)/i, 98],
  [/gtx\s*1660/i, 88],

  // NVIDIA GeForce RTX 20 / 30 / 40 / 50 (including common sheet typo GTX 2060)
  [/rtx\s*2050/i, 82],
  [/rtx\s*2060\s*super/i, 136],
  [/(?:rtx|gtx)\s*2060/i, 118],
  [/rtx\s*2070\s*super/i, 160],
  [/rtx\s*2070/i, 142],
  [/rtx\s*2080\s*(?:super|ti)/i, 195],
  [/rtx\s*2080/i, 174],
  [/rtx\s*3050\s*ti/i, 98],
  [/rtx\s*3050/i, 105],
  [/rtx\s*3060\s*ti/i, 178],
  [/rtx\s*3060|rtx\s*3000\s*series/i, 148],
  [/rtx\s*3070\s*ti/i, 210],
  [/rtx\s*3070/i, 195],
  [/rtx\s*3080\s*ti/i, 265],
  [/rtx\s*3080/i, 245],
  [/rtx\s*3090/i, 290],
  [/rtx\s*4050/i, 140],
  [/rtx\s*4060\s*ti/i, 205],
  [/rtx\s*4060/i, 176],
  [/rtx\s*4070\s*ti/i, 285],
  [/rtx\s*4070\s*super/i, 265],
  [/rtx\s*4070/i, 238],
  [/rtx\s*4080/i, 325],
  [/rtx\s*4090/i, 420],
  [/rtx\s*5060\s*ti/i, 235],
  [/rtx\s*5060/i, 205],
  [/rtx\s*5070\s*ti/i, 330],
  [/rtx\s*5070/i, 280],
  [/rtx\s*5080/i, 375],
  [/rtx\s*5090/i, 520],

  // NVIDIA MX Mobile Series
  [/mx\s*1[135]0/i, 20],
  [/mx\s*2[35]0/i, 24],
  [/mx\s*3[35]0/i, 28],
  [/mx\s*450/i, 36],
  [/mx\s*550|mx\s*570/i, 46],

  // AMD Radeon RX
  [/rx\s*460|rx\s*550\b/i, 34],
  [/rx\s*560/i, 42],
  [/rx\s*470/i, 62],
  [/rx\s*480/i, 70],
  [/rx\s*570\b/i, 66],
  [/rx\s*580/i, 74],
  [/rx\s*590/i, 84],
  [/vega\s*56/i, 108],
  [/vega\s*64/i, 122],
  [/rx\s*5500\s*xt/i, 76],
  [/rx\s*5600\s*xt/i, 118],
  [/rx\s*5700\s*xt/i, 136],
  [/rx\s*5700/i, 120],
  [/rx\s*6400/i, 48],
  [/rx\s*6500\s*xt/i, 64],
  [/rx\s*6600\s*xt|rx\s*6650\s*xt/i, 152],
  [/rx\s*6600/i, 134],
  [/rx\s*6700\s*xt|rx\s*6750\s*xt/i, 184],
  [/rx\s*6700/i, 162],
  [/rx\s*6800\s*xt/i, 242],
  [/rx\s*6800/i, 215],
  [/rx\s*6900\s*xt|rx\s*6950\s*xt/i, 268],
  [/rx\s*7600\s*xt/i, 168],
  [/rx\s*7600|rx\s*7000\s*series/i, 156],
  [/rx\s*7700\s*xt/i, 212],
  [/rx\s*7800\s*xt/i, 248],
  [/rx\s*7900\s*gre/i, 270],
  [/rx\s*7900\s*xtx/i, 355],
  [/rx\s*7900\s*xt/i, 310],
  [/rx\s*9070\s*xt/i, 330],
  [/rx\s*9070/i, 285],

  // Intel Arc
  [/arc\s*a310/i, 38],
  [/arc\s*a380/i, 54],
  [/arc\s*a580/i, 112],
  [/arc\s*a750/i, 128],
  [/arc\s*a770/i, 144],
  [/arc\s*b570/i, 152],
  [/arc\s*b580/i, 174],

  // Apple Silicon GPU
  [/apple\s*m1\s*max/i, 135],
  [/apple\s*m1\s*pro/i, 92],
  [/apple\s*m1/i, 56],
  [/apple\s*m2\s*max/i, 165],
  [/apple\s*m2\s*pro/i, 110],
  [/apple\s*m2/i, 68],
  [/apple\s*m3\s*max/i, 210],
  [/apple\s*m3\s*pro/i, 138],
  [/apple\s*m3/i, 85],
  [/apple\s*m4\s*(?:pro|max)/i, 195],
  [/apple\s*m4/i, 102],

  // Integrated / Generic Fallback Models
  [/amd\s*radeon(?:\s*tm)?\s*graphics/i, 32],
  [/radeon\s*vega/i, 28],
  [/intel\s*arc(?:\s*\(?tm\)?)?\s*graphics/i, 42],
];

function extractExplicitVramGB(text: string): number | null {
  const gbMatches =
    text.match(/(\d+(?:[.,]\d+)?)\s*gb\s*(?:vram|video\s*memory|dedicated|gpu)/i) ||
    text.match(/(?:vram|video\s*memory)\s*(?:of|:)?\s*(\d+(?:[.,]\d+)?)\s*gb/i) ||
    text.match(/^(\d+(?:[.,]\d+)?)\s*gb\b/i);
  if (gbMatches) {
    const v = parseFloat(gbMatches[1].replace(',', '.'));
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  const mbMatches = text.match(/(\d+)\s*mb\s*(?:vram|video\s*memory)/i);
  if (mbMatches) {
    const mb = parseFloat(mbMatches[1]);
    return Number.isFinite(mb) && mb > 0 ? Number((mb / 1024).toFixed(2)) : null;
  }
  return null;
}

function scoreSingleGpu(gpuText: string): {
  score: number | null;
  isGeneric: boolean;
  requiredVramGB: number | null;
  requiresCuda: boolean;
} {
  const clean = gpuText.trim();
  if (!clean) {
    return { score: null, isGeneric: false, requiredVramGB: null, requiresCuda: false };
  }

  const requiresCuda = /\bcuda\b/i.test(clean);
  const requiredVramGB = extractExplicitVramGB(clean);

  let matchedScore: number | null = null;
  for (const [pattern, score] of GPU_SCORE_TABLE) {
    if (pattern.test(clean)) {
      matchedScore = score;
      break;
    }
  }

  if (matchedScore !== null) {
    const isLaptop = /\blaptop\b|\bmobile\b|\bmax-q\b/i.test(clean);
    const alreadyMobile = /\b4050\b|\b2050\b|\bmx\s*\d|\b\d{3}m\b/i.test(clean);
    const adjusted =
      isLaptop && !alreadyMobile ? Math.round(matchedScore * 0.86) : matchedScore;
    return {
      score: Math.max(4, adjusted),
      isGeneric: false,
      requiredVramGB,
      requiresCuda,
    };
  }

  const isGenericVendor =
    /\bdirectx\b|\bshader\s*model\b|\bcuda\b|\bnvidia\s*\/\s*amd\b|\bcapable\b|\bgraphics\s*card\b|\bvideo\s*memory\b|\bopengl\b/i.test(
      clean
    ) || requiredVramGB !== null;

  if (isGenericVendor) {
    if (requiredVramGB !== null) {
      const vramScore =
        requiredVramGB >= 12
          ? 175
          : requiredVramGB >= 8
          ? 115
          : requiredVramGB >= 6
          ? 80
          : requiredVramGB >= 4
          ? 48
          : 22;
      return { score: vramScore, isGeneric: true, requiredVramGB, requiresCuda };
    }
    if (requiresCuda) {
      return { score: 28, isGeneric: true, requiredVramGB: null, requiresCuda: true };
    }
    return { score: 18, isGeneric: true, requiredVramGB: null, requiresCuda: false };
  }

  return { score: null, isGeneric: false, requiredVramGB, requiresCuda };
}

function splitHardwareAlternatives(rawReq: string): string[] {
  return rawReq
    .replace(/\bor\s+better\b|\bor\s+equivalent\b|\bor\s+higher\b|\bor\s+faster\b/gi, '')
    .split(/\s*(?:\bor\b|\/|\|)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

function scoreGpuRequirement(rawReq: string, explicitVramField?: string): {
  score: number | null;
  isGeneric: boolean;
  requiredVramGB: number | null;
  requiresCuda: boolean;
} {
  const parts = splitHardwareAlternatives(rawReq);
  let minConcreteScore: number | null = null;
  let minGenericScore: number | null = null;
  let minRequiredVram: number | null = extractExplicitVramGB(explicitVramField || '');
  let requiresCuda = /\bcuda\b/i.test(rawReq);

  for (const part of parts) {
    const res = scoreSingleGpu(part);
    if (res.requiresCuda) requiresCuda = true;
    if (res.requiredVramGB !== null) {
      minRequiredVram =
        minRequiredVram === null ? res.requiredVramGB : Math.min(minRequiredVram, res.requiredVramGB);
    }
    if (res.isGeneric) {
      if (res.score !== null) {
        minGenericScore =
          minGenericScore === null ? res.score : Math.min(minGenericScore, res.score);
      }
    } else if (res.score !== null) {
      minConcreteScore =
        minConcreteScore === null ? res.score : Math.min(minConcreteScore, res.score);
    }
  }

  if (minConcreteScore !== null) {
    return {
      score: minConcreteScore,
      isGeneric: false,
      requiredVramGB: minRequiredVram,
      requiresCuda,
    };
  }

  if (minGenericScore !== null) {
    return {
      score: minGenericScore,
      isGeneric: true,
      requiredVramGB: minRequiredVram,
      requiresCuda,
    };
  }

  const single = scoreSingleGpu(rawReq);
  return {
    ...single,
    requiredVramGB: minRequiredVram ?? single.requiredVramGB,
  };
}

function intelGenMultiplier(gen: number): number {
  if (gen <= 1) return 0.42;
  if (gen === 2) return 0.56;
  if (gen === 3) return 0.64;
  if (gen === 4) return 0.76;
  if (gen === 5) return 0.82;
  if (gen <= 7) return 0.92;
  if (gen === 8) return 1.15;
  if (gen === 9) return 1.28;
  if (gen === 10) return 1.44;
  if (gen === 11) return 1.6;
  if (gen === 12) return 2.25;
  if (gen === 13) return 2.55;
  return 2.75;
}

function ryzenGenMultiplier(genDigit: number): number {
  if (genDigit <= 1) return 0.92;
  if (genDigit === 2) return 1.05;
  if (genDigit === 3) return 1.32;
  if (genDigit === 4) return 1.42;
  if (genDigit === 5) return 1.85;
  if (genDigit === 6) return 1.9;
  if (genDigit === 7) return 2.35;
  if (genDigit === 8) return 2.25;
  return 2.65;
}

function parseRequiredCoreCount(cpuText: string): number | null {
  const numMatch = cpuText.match(/(\d+)\s*[-\s]?cores?\b/i);
  if (numMatch) {
    const n = Number(numMatch[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  if (/\bquad[\s-]*core\b/i.test(cpuText)) return 4;
  if (/\bhexa[\s-]*core\b/i.test(cpuText)) return 6;
  if (/\bocta[\s-]*core\b/i.test(cpuText)) return 8;
  if (/\bdual[\s-]*core\b/i.test(cpuText)) return 2;
  return null;
}

function parseRequiredGhz(cpuText: string): number | null {
  const ghzMatch = cpuText.match(/(\d+(?:[.,]\d+)?)\s*\+?\s*ghz/i);
  if (!ghzMatch) return null;
  const g = parseFloat(ghzMatch[1].replace(',', '.'));
  return Number.isFinite(g) && g > 0 ? g : null;
}

function scoreSingleCpu(cpuText: string): {
  score: number | null;
  isGeneric: boolean;
  requiredCores: number | null;
  requiredGhz: number | null;
} {
  const clean = cpuText.trim();
  const requiredCores = parseRequiredCoreCount(clean);
  const requiredGhz = parseRequiredGhz(clean);
  if (!clean) {
    return { score: null, isGeneric: false, requiredCores: null, requiredGhz: null };
  }

  // Legacy Core 2 / Athlon / FX
  if (/core\s*2\s*quad|q6600|q8\d{3}|q9\d{3}/i.test(clean)) {
    return { score: 26, isGeneric: false, requiredCores, requiredGhz };
  }
  if (/core\s*2\s*duo/i.test(clean)) {
    return { score: 15, isGeneric: false, requiredCores, requiredGhz };
  }
  if (/pentium|celeron|athlon\s*(?:ii|x2|x4)/i.test(clean)) {
    return { score: 22, isGeneric: false, requiredCores, requiredGhz };
  }
  if (/fx[\s-]*(?:4|6)\d{3}/i.test(clean)) {
    return { score: 34, isGeneric: false, requiredCores, requiredGhz };
  }
  if (/fx[\s-]*(?:8|9)\d{3}/i.test(clean)) {
    return { score: 48, isGeneric: false, requiredCores, requiredGhz };
  }

  // Intel Core i3 / i5 / i7 / i9 with exact model number (e.g. i3-530, i7-4770K, i5-12400F, i7-12650H)
  const intelModel = clean.match(/\bi([3579])[\s-]+(\d{3,5})([a-z]{0,3})/i);
  if (intelModel) {
    const tier = Number(intelModel[1]);
    const modelNum = intelModel[2];
    const suffix = (intelModel[3] || '').toUpperCase();
    const gen =
      modelNum.length === 3
        ? 1
        : modelNum.length === 4
        ? Number(modelNum[0])
        : Number(modelNum.slice(0, 2));

    const tierBase = tier === 9 ? 115 : tier === 7 ? 95 : tier === 5 ? 74 : 50;
    let mobileFactor = 1;
    if (suffix.includes('U')) mobileFactor = 0.72;
    else if (suffix.includes('P')) mobileFactor = 0.86;
    else if (suffix.includes('H')) mobileFactor = 0.96;

    return {
      score: Math.round(tierBase * intelGenMultiplier(gen) * mobileFactor),
      isGeneric: false,
      requiredCores,
      requiredGhz,
    };
  }

  // Intel Core Ultra (e.g. Ultra 7 155H / 265K)
  const ultraMatch = clean.match(/ultra\s*([579])\s*(\d{3})([a-z]{0,2})/i);
  if (ultraMatch) {
    const tier = Number(ultraMatch[1]);
    const base = tier === 9 ? 310 : tier === 7 ? 260 : 210;
    return { score: base, isGeneric: false, requiredCores, requiredGhz };
  }

  // AMD Ryzen 3 / 5 / 7 / 9 with model number (e.g. Ryzen 5 3600, Ryzen 7 7800X3D)
  const ryzenModel = clean.match(/ryzen\s*([3579])\s*(?:pro\s*)?(\d{4})([a-z0-9]*)/i);
  if (ryzenModel && !/series/i.test(clean.slice(clean.indexOf(ryzenModel[0])))) {
    const tier = Number(ryzenModel[1]);
    const genDigit = Number(ryzenModel[2][0]);
    const tierBase = tier === 9 ? 132 : tier === 7 ? 105 : tier === 5 ? 82 : 55;
    const isX3D = /x3d/i.test(ryzenModel[3] || '');
    return {
      score: Math.round(tierBase * ryzenGenMultiplier(genDigit) * (isX3D ? 1.18 : 1)),
      isGeneric: false,
      requiredCores,
      requiredGhz,
    };
  }

  // Generation-tagged mentions common in Tools & newer games ("Intel Core i7 (14th Gen+)" or "Intel 6th Gen" or "Ryzen 1000 Series")
  const intelGenTag = clean.match(/\bi([3579])\b[^)]*?(\d{1,2})(?:th|st|nd|rd)\s*gen/i);
  if (intelGenTag) {
    const tier = Number(intelGenTag[1]);
    const gen = Number(intelGenTag[2]);
    const tierBase = tier === 9 ? 115 : tier === 7 ? 95 : tier === 5 ? 74 : 50;
    return {
      score: Math.round(tierBase * intelGenMultiplier(gen)),
      isGeneric: false,
      requiredCores,
      requiredGhz,
    };
  }

  const genericIntelGen = clean.match(/\bintel(?:\s*®)?(?:\s*core(?:\s*™)?)?\s*(\d{1,2})(?:th|st|nd|rd)\s*gen/i);
  if (genericIntelGen) {
    const gen = Number(genericIntelGen[1]);
    return {
      score: Math.round(74 * intelGenMultiplier(gen)),
      isGeneric: false,
      requiredCores,
      requiredGhz,
    };
  }

  const ryzenSeriesTag = clean.match(/ryzen(?:\s*™)?(?:\s*([3579]))?\b[^)]*?(\d)000\s*series/i);
  if (ryzenSeriesTag) {
    const tier = ryzenSeriesTag[1] ? Number(ryzenSeriesTag[1]) : 5;
    const genDigit = Number(ryzenSeriesTag[2]);
    const tierBase = tier === 9 ? 132 : tier === 7 ? 105 : tier === 5 ? 82 : 55;
    return {
      score: Math.round(tierBase * ryzenGenMultiplier(genDigit)),
      isGeneric: false,
      requiredCores,
      requiredGhz,
    };
  }

  // Threadripper / Xeon
  if (/threadripper|xeon/i.test(clean)) {
    return { score: 220, isGeneric: false, requiredCores, requiredGhz };
  }

  // Apple Silicon
  if (/apple\s*m4/i.test(clean)) return { score: 240, isGeneric: false, requiredCores, requiredGhz };
  if (/apple\s*m3/i.test(clean)) return { score: 205, isGeneric: false, requiredCores, requiredGhz };
  if (/apple\s*m2/i.test(clean)) return { score: 175, isGeneric: false, requiredCores, requiredGhz };
  if (/apple\s*m1/i.test(clean)) return { score: 145, isGeneric: false, requiredCores, requiredGhz };

  // Generic Intel / Ryzen tiers without explicit gen
  if (/\bi9\b|ryzen\s*9\b/i.test(clean)) return { score: 170, isGeneric: false, requiredCores, requiredGhz };
  if (/\bi7\b|ryzen\s*7\b/i.test(clean)) return { score: 120, isGeneric: false, requiredCores, requiredGhz };
  if (/\bi5\b|ryzen\s*5\b/i.test(clean)) return { score: 85, isGeneric: false, requiredCores, requiredGhz };
  if (/\bi3\b|ryzen\s*3\b/i.test(clean)) return { score: 50, isGeneric: false, requiredCores, requiredGhz };

  // Core count / GHz requirement strings common in Tools
  if (requiredCores !== null) {
    return {
      score: requiredCores * 22,
      isGeneric: true,
      requiredCores,
      requiredGhz,
    };
  }
  if (requiredGhz !== null) {
    return {
      score: requiredGhz >= 3.5 ? 95 : requiredGhz >= 3 ? 75 : 42,
      isGeneric: true,
      requiredCores,
      requiredGhz,
    };
  }
  if (
    /intel\s*\/\s*amd|processor|multi-?core|amd64|x64|64-bit|modern\s*cpu|last\s*\d+\s*years|avx|f16c|lga\s*1700|single-core/i.test(
      clean
    )
  ) {
    return { score: 35, isGeneric: true, requiredCores, requiredGhz };
  }

  return { score: null, isGeneric: false, requiredCores: null, requiredGhz: null };
}

function scoreCpuRequirement(rawReq: string): {
  score: number | null;
  isGeneric: boolean;
  requiredCores: number | null;
  requiredGhz: number | null;
} {
  const parts = splitHardwareAlternatives(rawReq);
  let minScore: number | null = null;
  let minCores: number | null = parseRequiredCoreCount(rawReq);
  let minGhz: number | null = parseRequiredGhz(rawReq);
  let anyGeneric = false;

  for (const part of parts) {
    const res = scoreSingleCpu(part);
    if (res.isGeneric) anyGeneric = true;
    if (res.score !== null) {
      minScore = minScore === null ? res.score : Math.min(minScore, res.score);
    }
    if (res.requiredCores !== null) {
      minCores = minCores === null ? res.requiredCores : Math.min(minCores, res.requiredCores);
    }
    if (res.requiredGhz !== null) {
      minGhz = minGhz === null ? res.requiredGhz : Math.min(minGhz, res.requiredGhz);
    }
  }

  if (minScore === null) {
    return scoreSingleCpu(rawReq);
  }
  return { score: minScore, isGeneric: anyGeneric, requiredCores: minCores, requiredGhz: minGhz };
}

function getEffectivePhysicalCores(specs: SystemHardwareSpecs): number | null {
  if (typeof specs.cpuPhysicalCores === 'number' && specs.cpuPhysicalCores > 0) {
    return specs.cpuPhysicalCores;
  }
  return null;
}

function scoreUserCpu(specs: SystemHardwareSpecs): { score: number | null; label: string } {
  const cpuName = (specs.cpuName || '').trim();
  const isUnknownCpuName =
    !cpuName ||
    /^(?:unknown|unavailable|browser-reported|desktop processor|processor)/i.test(cpuName);
  const scored = scoreSingleCpu(cpuName);
  if (scored.score !== null && !scored.isGeneric) {
    return { score: scored.score, label: cpuName };
  }
  const coreMetric = specs.cpuPhysicalCores ?? specs.cpuCores;
  if (!isUnknownCpuName && coreMetric !== null && coreMetric > 0 && specs.cpuSpeedGhz !== null && specs.cpuSpeedGhz > 0) {
    const factor = specs.cpuPhysicalCores ? 18 : 12;
    const estScore = Math.round(coreMetric * factor * (specs.cpuSpeedGhz / 3.0));
    return { score: Math.max(20, estScore), label: cpuName };
  }
  return { score: null, label: cpuName || 'Unknown CPU' };
}

function scoreUserGpu(specs: SystemHardwareSpecs): {
  score: number | null;
  isNvidia: boolean;
  detectedVramGB: number | null;
} {
  const name = specs.gpuName || '';
  const isNvidia = /nvidia|geforce|rtx|gtx|quadro/i.test(name);
  const single = scoreSingleGpu(name);
  const detectedVramGB =
    typeof specs.gpuVramGB === 'number' && Number.isFinite(specs.gpuVramGB) && specs.gpuVramGB > 0
      ? specs.gpuVramGB
      : null;

  return {
    score: single.score,
    isNvidia,
    detectedVramGB,
  };
}

function parseRamRequirementGB(rawRam?: string): number | null {
  if (!rawRam) return null;
  const matches = rawRam.match(/(\d+(?:[.,]\d+)?)\s*\+?\s*(gb|mb)/i);
  if (!matches) return null;
  const val = parseFloat(matches[1].replace(',', '.'));
  if (Number.isNaN(val) || val <= 0) return null;
  return matches[2].toUpperCase() === 'MB' ? Number((val / 1024).toFixed(2)) : val;
}

function parseStorageSizeGB(sizeStr?: string): number | null {
  if (!sizeStr) return null;
  const match = sizeStr.match(/(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)/i);
  if (!match) return null;
  const val = parseFloat(match[1].replace(',', '.'));
  if (Number.isNaN(val) || val <= 0) return null;
  const unit = match[2].toUpperCase();
  if (unit === 'TB') return Math.round(val * 1024 * 10) / 10;
  if (unit === 'MB') return Math.round((val / 1024) * 10) / 10;
  return val;
}

function formatDeltaPercent(delta: number): string {
  const rounded = Math.round(delta);
  const absFormatted = Math.abs(rounded).toLocaleString();
  return rounded >= 0 ? `+${absFormatted}%` : `-${absFormatted}%`;
}

function evaluateOsRequirement(
  reqOsRaw: string,
  specs: SystemHardwareSpecs,
  isMinimumCheck = false
): RequirementCheckRow {
  const reqOs = reqOsRaw.trim();
  const userOsName = (specs.osName || '').trim() || 'Unknown OS';
  const userPlatform = (
    specs.osPlatform && specs.osPlatform !== 'unknown'
      ? specs.osPlatform
      : inferOsPlatformFromName(userOsName)
  ).toLowerCase();

  const reqLower = reqOs.toLowerCase();
  const reqWindows =
    /\bwin(?:dows)?(?:\s*(?:11|10|8\.1|8|7|vista|xp))?\b/i.test(reqLower);
  const reqLinux = /\b(?:linux|ubuntu|debian|fedora|steamos|arch)\b/i.test(reqLower);
  const reqMac = /\b(?:mac\s?os|osx|darwin)\b/i.test(reqLower);
  const reqMentionsWin11 = /\bwin(?:dows)?\s*11\b/i.test(reqLower);
  const reqWin10 = /\bwin(?:dows)?\s*10\b/i.test(reqLower);
  const reqMentionsOlderWin = /\bwin(?:dows)?\s*(?:10|8\.1|8|7|vista|xp)\b/i.test(reqLower);
  // Short sheet tag "win11" is a catalog OS default rather than a hard Win11-only lock
  const isShortCatalogWin11Tag = /^win\s*11$/i.test(reqOs);
  const reqWin11Only =
    !isShortCatalogWin11Tag &&
    (/\bwin(?:dows)?\s*11\s*(?:only|required|64-?bit|22h2|23h2|24h2|25h2|\+)\b/i.test(reqLower) ||
      /\bbuild\s*22\d{3}/i.test(reqLower) ||
      (reqMentionsWin11 && !reqMentionsOlderWin));

  let status: ComponentStatus = 'unknown';
  let statusText = 'Unknown';
  let reason: string | undefined;

  if (userPlatform === 'browser' || userPlatform === 'unknown' || /^unknown/i.test(userOsName)) {
    status = 'unknown';
    statusText = 'Verify OS';
    reason = 'Operating system could not be confirmed';
  } else if (!reqWindows && !reqLinux && !reqMac) {
    status = 'unknown';
    statusText = 'Verify OS';
    reason = 'OS requirement could not be parsed';
  } else if (userPlatform === 'linux') {
    if (reqLinux) {
      status = 'pass';
      statusText = 'Compatible';
    } else {
      status = 'fail';
      statusText = reqMac && !reqWindows ? 'macOS Only' : 'Windows Only';
      reason = `Requires ${reqOs} (detected Linux)`;
    }
  } else if (userPlatform === 'darwin') {
    if (reqMac) {
      status = 'pass';
      statusText = 'Compatible';
    } else {
      status = 'fail';
      statusText = reqLinux && !reqWindows ? 'Linux Only' : 'Windows Only';
      reason = `Requires ${reqOs} (detected macOS)`;
    }
  } else if (userPlatform === 'win32') {
    if (!reqWindows) {
      status = 'fail';
      statusText = 'Incompatible OS';
      reason = `Requires ${reqOs} (detected Windows)`;
    } else {
      const winVer = specs.osVersion ? Number.parseFloat(specs.osVersion) : null;
      const winBuild = specs.osBuild ? Number.parseInt(specs.osBuild, 10) : null;
      // Browsers report frozen "Windows NT 10.0" for both Win 10 and Win 11
      const isAmbiguousWin10Or11 = /\bwindows\s*10\s*\/\s*11\b/i.test(userOsName);
      const isWin11 =
        isAmbiguousWin10Or11 ||
        (winBuild !== null && Number.isFinite(winBuild) && winBuild >= 22000) ||
        /\bwindows\s*11\b/i.test(userOsName);
      const isWin10 =
        !isWin11 &&
        ((winVer !== null && winVer >= 10) || /\bwindows\s*10\b/i.test(userOsName));
      const isLegacyWin = !isWin11 && !isWin10 && winVer !== null && winVer < 10;

      if (isLegacyWin && (reqWin10 || reqMentionsWin11)) {
        status = 'fail';
        statusText = 'Upgrade OS';
        reason = `Requires ${reqOs}`;
      } else if (isWin10 && reqWin11Only && !isMinimumCheck) {
        status = 'fail';
        statusText = 'Win 11 Req.';
        reason = 'Explicitly requires Windows 11';
      } else {
        status = 'pass';
        statusText = 'Compatible';
      }
    }
  }

  return {
    key: 'os',
    label: 'OS',
    requiredText: reqOs,
    userText: userOsName,
    status,
    deltaPercent: null,
    statusText,
    reason,
  };
}

function evaluateTierRows(
  tier: RequirementTier,
  fallbackStorageGB: number | null,
  specs: SystemHardwareSpecs,
  isMinimumCheck: boolean
): { rows: RequirementCheckRow[]; weakComponents: CheckRowKey[] } {
  const rows: RequirementCheckRow[] = [];
  const weakComponents: CheckRowKey[] = [];

  const userGpu = scoreUserGpu(specs);
  const userCpu = scoreUserCpu(specs);

  const gpuName = (specs.gpuName || '').trim();
  const isGpuUnknown =
    !gpuName ||
    /^(?:unknown|unavailable|graphics adapter|integrated\s*\/\s*standard\s*gpu|web\s*gpu|browser gpu)/i.test(
      gpuName
    );

  // 1. Operating System
  if (tier.os) {
    const osRow = evaluateOsRequirement(tier.os, specs, isMinimumCheck);
    if (osRow.status === 'fail') weakComponents.push('os');
    rows.push(osRow);
  }

  // 2. Graphics / GPU & VRAM
  if (tier.gpu || tier.vram) {
    const reqDisplay = [tier.gpu, tier.vram && !tier.gpu?.toLowerCase().includes('vram') ? `${tier.vram} VRAM` : '']
      .filter(Boolean)
      .join(' · ');
    const reqGpu = scoreGpuRequirement(tier.gpu || '', tier.vram);
    let status: ComponentStatus = 'unknown';
    let deltaPercent: number | null = null;
    let statusText = 'Unknown';
    let reason: string | undefined;

    if (reqGpu.requiresCuda && !isGpuUnknown && !userGpu.isNvidia && userGpu.score !== null) {
      status = 'fail';
      statusText = 'NVIDIA CUDA Req.';
      reason = 'Requires NVIDIA GPU with CUDA';
      weakComponents.push('gpu');
    } else if (
      reqGpu.requiredVramGB !== null &&
      userGpu.detectedVramGB !== null &&
      userGpu.detectedVramGB < reqGpu.requiredVramGB
    ) {
      status = 'fail';
      statusText = `Low VRAM (${userGpu.detectedVramGB} GB)`;
      reason = `Needs ${reqGpu.requiredVramGB} GB VRAM`;
      weakComponents.push('gpu');
    } else if (reqGpu.requiredVramGB !== null && userGpu.detectedVramGB === null) {
      // Do NOT guess VRAM if unverified and explicitly required
      if (reqGpu.score !== null && !reqGpu.isGeneric && userGpu.score !== null && userGpu.score < reqGpu.score * 0.92) {
        deltaPercent = ((userGpu.score - reqGpu.score) / reqGpu.score) * 100;
        status = 'fail';
        statusText = `${formatDeltaPercent(deltaPercent)} · Weak GPU`;
        reason = isMinimumCheck ? 'GPU below minimum' : 'GPU below recommended';
        weakComponents.push('gpu');
      } else {
        status = 'unknown';
        statusText = `Verify VRAM (${reqGpu.requiredVramGB} GB)`;
        reason = 'Dedicated VRAM unavailable to verify requirement';
      }
    } else if (reqGpu.score !== null && userGpu.score !== null) {
      deltaPercent = ((userGpu.score - reqGpu.score) / reqGpu.score) * 100;
      if (userGpu.score >= reqGpu.score * 0.92) {
        status = 'pass';
        statusText = reqGpu.isGeneric ? 'Enough' : formatDeltaPercent(deltaPercent);
      } else {
        status = 'fail';
        statusText = `${formatDeltaPercent(deltaPercent)} · Weak GPU`;
        reason = isMinimumCheck ? 'GPU below minimum' : 'GPU below recommended';
        weakComponents.push('gpu');
      }
    } else if (reqGpu.requiredVramGB !== null && userGpu.detectedVramGB !== null) {
      status = 'pass';
      statusText = `${userGpu.detectedVramGB} GB VRAM`;
    } else if (reqGpu.isGeneric && !isGpuUnknown && userGpu.score !== null) {
      status = 'pass';
      statusText = 'Enough';
    } else {
      reason = 'GPU specification or requirement could not be verified';
    }

    rows.push({
      key: 'gpu',
      label: 'Graphics',
      requiredText: reqDisplay,
      userText: isGpuUnknown
        ? 'Unknown GPU'
        : userGpu.detectedVramGB !== null
        ? `${gpuName} (${userGpu.detectedVramGB} GB)`
        : gpuName,
      status,
      deltaPercent,
      statusText,
      reason,
    });
  }

  // 3. Processor / CPU
  if (tier.cpu) {
    const reqCpu = scoreCpuRequirement(tier.cpu);
    let status: ComponentStatus = 'unknown';
    let deltaPercent: number | null = null;
    let statusText = 'Unknown';
    let reason: string | undefined;

    const userPhysCores = getEffectivePhysicalCores(specs);
    const userClockGhz = specs.cpuSpeedGhz;

    if (reqCpu.requiredCores !== null && userPhysCores !== null && userPhysCores < reqCpu.requiredCores) {
      status = 'fail';
      statusText = `${userPhysCores}C (<${reqCpu.requiredCores}C req)`;
      reason = `Needs ${reqCpu.requiredCores}+ physical CPU cores`;
      weakComponents.push('cpu');
    } else if (
      reqCpu.requiredCores !== null &&
      userPhysCores === null &&
      specs.cpuCores !== null &&
      specs.cpuCores < reqCpu.requiredCores
    ) {
      status = 'fail';
      statusText = `${specs.cpuCores}T (<${reqCpu.requiredCores}C req)`;
      reason = `Needs ${reqCpu.requiredCores}+ CPU cores`;
      weakComponents.push('cpu');
    } else if (
      reqCpu.requiredGhz !== null &&
      userClockGhz !== null &&
      userClockGhz < reqCpu.requiredGhz &&
      userCpu.score === null
    ) {
      status = 'fail';
      statusText = `${userClockGhz} GHz (<${reqCpu.requiredGhz} GHz)`;
      reason = `Needs ${reqCpu.requiredGhz} GHz+`;
      weakComponents.push('cpu');
    } else if (reqCpu.score !== null && userCpu.score !== null) {
      deltaPercent = ((userCpu.score - reqCpu.score) / reqCpu.score) * 100;
      if (userCpu.score >= reqCpu.score * 0.92) {
        status = 'pass';
        statusText = reqCpu.isGeneric ? 'Enough' : formatDeltaPercent(deltaPercent);
      } else {
        status = 'fail';
        statusText = `${formatDeltaPercent(deltaPercent)} · Weak CPU`;
        reason = isMinimumCheck ? 'Processor below minimum' : 'Processor below recommended';
        weakComponents.push('cpu');
      }
    } else if (
      reqCpu.requiredCores !== null &&
      ((userPhysCores !== null && userPhysCores >= reqCpu.requiredCores) ||
        (userPhysCores === null && specs.cpuCores !== null && specs.cpuCores >= reqCpu.requiredCores * 2))
    ) {
      status = 'pass';
      statusText = 'Enough';
    } else if (reqCpu.isGeneric && userCpu.score !== null) {
      status = 'pass';
      statusText = 'Enough';
    } else {
      reason = 'CPU specification or requirement could not be verified';
    }

    const coreLabel =
      specs.cpuPhysicalCores && specs.cpuCores
        ? `${specs.cpuPhysicalCores}C/${specs.cpuCores}T`
        : specs.cpuCores
        ? `${specs.cpuCores} threads`
        : '';

    rows.push({
      key: 'cpu',
      label: 'Processor',
      requiredText: tier.cpu,
      userText: coreLabel ? `${userCpu.label} (${coreLabel})` : userCpu.label,
      status,
      deltaPercent,
      statusText,
      reason,
    });
  }

  // 4. Memory / RAM
  if (tier.ram) {
    const reqRamGB = parseRamRequirementGB(tier.ram);
    let status: ComponentStatus = 'unknown';
    let statusText = 'Unknown';
    let deltaPercent: number | null = null;
    let reason: string | undefined;

    if (reqRamGB !== null && specs.ramGB !== null && specs.ramGB > 0) {
      deltaPercent = ((specs.ramGB - reqRamGB) / reqRamGB) * 100;
      if (specs.ramGB >= reqRamGB) {
        status = 'pass';
        statusText = 'Enough';
      } else if (specs.ramIsApprox && specs.ramGB >= 8 && reqRamGB > 8) {
        status = 'unknown';
        statusText = `Verify (${reqRamGB} GB req.)`;
        reason = 'Browser caps RAM reporting at 8 GB';
      } else {
        status = 'fail';
        const missing = Math.ceil(reqRamGB - specs.ramGB);
        statusText = `Weak RAM (-${missing} GB)`;
        reason = `Needs ${reqRamGB} GB RAM`;
        weakComponents.push('ram');
      }
    } else {
      reason = 'RAM capacity or requirement unknown';
    }

    rows.push({
      key: 'ram',
      label: 'Memory',
      requiredText: tier.ram,
      userText:
        specs.ramGB !== null && specs.ramGB > 0
          ? specs.ramIsApprox
            ? `${specs.ramGB} GB+ (Browser cap)`
            : specs.ramAvailableGB !== null && specs.ramAvailableGB !== undefined
            ? `${specs.ramGB} GB (${specs.ramAvailableGB} GB avail.)`
            : `${specs.ramGB} GB`
          : 'Unknown',
      status,
      deltaPercent,
      statusText,
      reason,
    });
  }

  // 5. Storage / Free Space (Explicit tier.storage first, then catalog sizes fallback)
  const storageReqGB = parseStorageSizeGB(tier.storage) ?? fallbackStorageGB;
  if (storageReqGB !== null && storageReqGB > 0) {
    let status: ComponentStatus = 'unknown';
    let statusText = 'Unknown';
    let reason: string | undefined;
    const driveLabel = specs.spaceDrive;

    if (specs.freeSpaceGB !== null) {
      if (specs.freeSpaceGB >= storageReqGB) {
        status = 'pass';
        statusText = 'Enough';
      } else {
        status = 'fail';
        const neededMore = Math.ceil(storageReqGB - specs.freeSpaceGB);
        statusText = `Low Space (-${neededMore} GB)`;
        reason = `Need ${storageReqGB} GB free on ${driveLabel || 'target drive'}`;
        weakComponents.push('space');
      }
    } else {
      reason = 'Free disk space unavailable';
    }

    rows.push({
      key: 'space',
      label: 'Space',
      requiredText: tier.storage
        ? driveLabel
          ? `${tier.storage} (${driveLabel})`
          : tier.storage
        : driveLabel
        ? `~${storageReqGB} GB on ${driveLabel}`
        : `~${storageReqGB} GB`,
      userText:
        specs.freeSpaceGB !== null
          ? `${specs.freeSpaceGB.toFixed(1)} GB free`
          : 'Unknown',
      status,
      deltaPercent: null,
      statusText,
      reason,
    });
  }

  return { rows, weakComponents };
}

const MAX_CACHE_ENTRIES = 6000;
const canRunEvalCache = new Map<string, CanRunEvaluation>();

function buildCacheKey(game: GameItem, specs: SystemHardwareSpecs): string {
  return [
    specs.source,
    specs.osName,
    specs.osPlatform ?? '',
    specs.osVersion ?? '',
    specs.osBuild ?? '',
    specs.cpuName,
    specs.cpuPhysicalCores ?? '',
    specs.cpuCores ?? '',
    specs.cpuSpeedGhz ?? '',
    specs.gpuName,
    specs.gpuVramGB ?? '',
    specs.ramGB ?? '',
    specs.freeSpaceGB ?? '',
    specs.spaceDrive ?? '',
    game.tab,
    game.id,
    game.parsedRequirements.raw,
    game.originalSize,
    game.repackSize,
  ].join('|');
}

export function clearCanRunEvaluationCache(): void {
  canRunEvalCache.clear();
}

export function evaluateCanRunGame(
  game: GameItem,
  specs: SystemHardwareSpecs
): CanRunEvaluation {
  const key = buildCacheKey(game, specs);
  const cached = canRunEvalCache.get(key);
  if (cached) return cached;

  const result = computeCanRunGame(game, specs);
  if (canRunEvalCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = canRunEvalCache.keys().next().value;
    if (oldestKey !== undefined) {
      canRunEvalCache.delete(oldestKey);
    }
  }
  canRunEvalCache.set(key, result);
  return result;
}

const LABEL_MAP: Record<CheckRowKey, string> = {
  os: 'OS',
  gpu: 'GPU',
  cpu: 'CPU',
  ram: 'RAM',
  space: 'Storage',
};

function hasTierFields(tier?: RequirementTier): tier is RequirementTier {
  if (!tier) return false;
  return Boolean(
    tier.os || tier.ram || tier.cpu || tier.gpu || tier.vram || tier.storage || tier.directX
  );
}

function canTrustBrowserEstimatedPass(
  rows: RequirementCheckRow[],
  specs: SystemHardwareSpecs
): boolean {
  if (specs.source !== 'browser') return false;
  const passed = rows.filter((r) => r.status === 'pass');
  const unknown = rows.filter((r) => r.status === 'unknown');
  if (passed.length < 2 || unknown.length === 0) return false;
  if (!specs.gpuName || /^unknown/i.test(specs.gpuName)) return false;

  const gpuRow = rows.find((r) => r.key === 'gpu');
  if (gpuRow && gpuRow.status === 'unknown' && !/^Verify VRAM/i.test(gpuRow.statusText)) {
    return false;
  }

  return unknown.every((r) => {
    if (r.key === 'space' && specs.freeSpaceGB === null) return true;
    if (r.key === 'ram' && specs.ramIsApprox) return true;
    if (r.key === 'gpu' && /^Verify VRAM/i.test(gpuRow?.statusText || r.statusText)) return true;
    if (
      r.key === 'cpu' &&
      specs.cpuCores !== null &&
      specs.cpuCores >= 4 &&
      /^\d+-Thread Processor$/i.test(specs.cpuName || '')
    ) {
      return true;
    }
    return false;
  });
}

function computeCanRunGame(
  game: GameItem,
  specs: SystemHardwareSpecs
): CanRunEvaluation {
  const reqs = game.parsedRequirements;
  const fallbackStorageGB =
    parseStorageSizeGB(game.originalSize) ?? parseStorageSizeGB(game.repackSize);

  const hasMinTier = hasTierFields(reqs.minimum);
  const hasRecTier = hasTierFields(reqs.recommended) && !reqs.isExplicitMinimumOnly;
  const hasAnyReqs = hasMinTier || hasRecTier || Boolean(reqs.raw);

  if (!hasAnyReqs && fallbackStorageGB === null) {
    return {
      status: 'unknown',
      tierStatus: 'insufficient-data',
      evaluatedTier: 'none',
      meetsRecommended: false,
      meetsMinimum: false,
      headline: 'Insufficient Data',
      shortBadge: 'Insufficient Data',
      summaryText: 'Catalog entry has no hardware requirements specified.',
      weakComponents: [],
      weakLabels: [],
      rows: [],
      hasRequirements: false,
      hasRecommendedTier: false,
      hasMinimumTier: false,
    };
  }

  // Case A: Explicit Recommended tier exists -> prioritize Recommended first!
  if (hasRecTier && reqs.recommended) {
    const recEval = evaluateTierRows(reqs.recommended, fallbackStorageGB, specs, false);
    const recPassed = recEval.rows.filter((r) => r.status === 'pass');
    const recUnknown = recEval.rows.filter((r) => r.status === 'unknown');
    const recWeak = recEval.weakComponents;

    if (hasMinTier && reqs.minimum) {
      const minEval = evaluateTierRows(reqs.minimum, fallbackStorageGB, specs, true);
      const minUnknown = minEval.rows.filter((r) => r.status === 'unknown');
      const minWeak = minEval.weakComponents;

      // Fails Minimum -> Cannot Run
      if (minWeak.length > 0) {
        const weakLabels = minWeak.map((k) => LABEL_MAP[k]);
        return {
          status: 'cannot-run',
          tierStatus: 'cannot-run',
          evaluatedTier: 'minimum',
          meetsRecommended: false,
          meetsMinimum: false,
          headline: "Below Minimum Requirements",
          shortBadge: `Weak ${weakLabels[0]}${weakLabels.length > 1 ? ` +${weakLabels.length - 1}` : ''}`,
          summaryText: `Weak component in your PC: ${weakLabels.join(', ')}`,
          weakComponents: minWeak,
          weakLabels,
          rows: minEval.rows,
          hasRequirements: true,
          hasRecommendedTier: true,
          hasMinimumTier: true,
        };
      }

      // Passes Recommended checks (strict on Desktop, or browser-verified when browser hides disk/VRAM/CPU model) -> Recommended Ready!
      if (
        recWeak.length === 0 &&
        recPassed.length > 0 &&
        (recUnknown.length === 0 || canTrustBrowserEstimatedPass(recEval.rows, specs))
      ) {
        const isBrowserEst = recUnknown.length > 0;
        return {
          status: 'can-run',
          tierStatus: 'recommended',
          evaluatedTier: 'recommended',
          meetsRecommended: true,
          meetsMinimum: true,
          headline: 'Meets Recommended Specs',
          shortBadge: 'Recommended',
          summaryText: isBrowserEst
            ? `Meets detected specs (${recPassed.map((r) => r.label).slice(0, 4).join(', ')}). Disk space & VRAM can be verified in Desktop.`
            : `Meets Recommended on ${recPassed.map((r) => r.label).slice(0, 4).join(', ')}`,
          weakComponents: [],
          weakLabels: [],
          rows: recEval.rows,
          hasRequirements: true,
          hasRecommendedTier: true,
          hasMinimumTier: true,
        };
      }

      // Fails Recommended while passing Minimum -> Minimum Only!
      if (
        recWeak.length > 0 &&
        minEval.rows.some((r) => r.status === 'pass') &&
        (minUnknown.length === 0 || canTrustBrowserEstimatedPass(minEval.rows, specs))
      ) {
        const weakLabels = recWeak.map((k) => LABEL_MAP[k]);
        return {
          status: 'minimum-only',
          tierStatus: 'minimum-only',
          evaluatedTier: 'minimum',
          meetsRecommended: false,
          meetsMinimum: true,
          headline: 'Meets Minimum Only',
          shortBadge: 'Min Only',
          summaryText: `Passes Minimum specs, but below Recommended on ${weakLabels.join(', ')}.`,
          weakComponents: recWeak,
          weakLabels,
          rows: recEval.rows,
          hasRequirements: true,
          hasRecommendedTier: true,
          hasMinimumTier: true,
        };
      }

      // Unverified specs -> Insufficient Data
      const unknownNames = (recUnknown.length > 0 ? recUnknown : minUnknown)
        .map((r) => r.label)
        .join(', ');
      return {
        status: 'unknown',
        tierStatus: 'insufficient-data',
        evaluatedTier: 'recommended',
        meetsRecommended: false,
        meetsMinimum: false,
        headline: 'Insufficient Data',
        shortBadge: 'Insufficient Data',
        summaryText: unknownNames
          ? `Unverified component checks: ${unknownNames}. Unknown specs are never treated as passing.`
          : 'Hardware specifications or requirements could not be verified.',
        weakComponents: recWeak,
        weakLabels: recWeak.map((k) => LABEL_MAP[k]),
        rows: recEval.rows,
        hasRequirements: true,
        hasRecommendedTier: true,
        hasMinimumTier: true,
      };
    }

    // Single-tier target specs (Recommended without separate Minimum block)
    if (recWeak.length > 0) {
      const weakLabels = recWeak.map((k) => LABEL_MAP[k]);
      return {
        status: 'cannot-run',
        tierStatus: 'cannot-run',
        evaluatedTier: 'recommended',
        meetsRecommended: false,
        meetsMinimum: false,
        headline: 'Below Recommended Specs',
        shortBadge: `Weak ${weakLabels[0]}${weakLabels.length > 1 ? ` +${weakLabels.length - 1}` : ''}`,
        summaryText: `Below Recommended on: ${weakLabels.join(', ')}. Minimum specs aren't listed here—your PC may still run it on lower settings.`,
        weakComponents: recWeak,
        weakLabels,
        rows: recEval.rows,
        hasRequirements: true,
        hasRecommendedTier: true,
        hasMinimumTier: false,
      };
    }

    const isBrowserEstSingle = recUnknown.length > 0 && canTrustBrowserEstimatedPass(recEval.rows, specs);
    if (recPassed.length === 0 || (recUnknown.length > 0 && !isBrowserEstSingle)) {
      const unknownNames = recUnknown.map((r) => r.label).join(', ');
      return {
        status: 'unknown',
        tierStatus: 'insufficient-data',
        evaluatedTier: 'recommended',
        meetsRecommended: false,
        meetsMinimum: false,
        headline: 'Insufficient Data',
        shortBadge: 'Insufficient Data',
        summaryText: unknownNames
          ? `Unverified component checks: ${unknownNames}. Unknown specs are never treated as passing.`
          : 'Hardware specifications or requirements could not be verified.',
        weakComponents: [],
        weakLabels: [],
        rows: recEval.rows,
        hasRequirements: true,
        hasRecommendedTier: true,
        hasMinimumTier: false,
      };
    }

    return {
      status: 'can-run',
      tierStatus: 'recommended',
      evaluatedTier: 'recommended',
      meetsRecommended: true,
      meetsMinimum: true,
      headline: 'Meets Recommended Specs',
      shortBadge: 'Recommended',
      summaryText: isBrowserEstSingle
        ? `Meets detected specs (${recPassed.map((r) => r.label).slice(0, 4).join(', ')}). Disk space & VRAM can be verified in Desktop.`
        : `Meets Recommended on ${recPassed.map((r) => r.label).slice(0, 4).join(', ')}`,
      weakComponents: [],
      weakLabels: [],
      rows: recEval.rows,
      hasRequirements: true,
      hasRecommendedTier: true,
      hasMinimumTier: false,
    };
  }

  // Case B: Explicit Minimum-Only specs (Recommended missing -> NEVER mark Recommended!)
  const minTier: RequirementTier = reqs.minimum || {
    os: reqs.os,
    ram: reqs.ram,
    cpu: reqs.cpu,
    gpu: reqs.gpu,
    vram: reqs.vram,
    storage: reqs.storage,
  };
  const minEval = evaluateTierRows(minTier, fallbackStorageGB, specs, true);
  const minPassed = minEval.rows.filter((r) => r.status === 'pass');
  const minUnknown = minEval.rows.filter((r) => r.status === 'unknown');
  const minWeak = minEval.weakComponents;

  if (minWeak.length > 0) {
    const weakLabels = minWeak.map((k) => LABEL_MAP[k]);
    return {
      status: 'cannot-run',
      tierStatus: 'cannot-run',
      evaluatedTier: 'minimum',
      meetsRecommended: false,
      meetsMinimum: false,
      headline: "Below Minimum Requirements",
      shortBadge: `Weak ${weakLabels[0]}${weakLabels.length > 1 ? ` +${weakLabels.length - 1}` : ''}`,
      summaryText: `Weak component in your PC: ${weakLabels.join(', ')}`,
      weakComponents: minWeak,
      weakLabels,
      rows: minEval.rows,
      hasRequirements: true,
      hasRecommendedTier: false,
      hasMinimumTier: true,
    };
  }

  if (minPassed.length === 0 || minUnknown.length > 0) {
    const unknownNames = minUnknown.map((r) => r.label).join(', ');
    return {
      status: 'unknown',
      tierStatus: 'insufficient-data',
      evaluatedTier: 'minimum',
      meetsRecommended: false,
      meetsMinimum: false,
      headline: 'Insufficient Data',
      shortBadge: 'Insufficient Data',
      summaryText: unknownNames
        ? `Unverified component checks: ${unknownNames}. Unknown specs are never treated as passing.`
        : 'Recommended specifications are missing and requirements could not be verified.',
      weakComponents: [],
      weakLabels: [],
      rows: minEval.rows,
      hasRequirements: true,
      hasRecommendedTier: false,
      hasMinimumTier: true,
    };
  }

  return {
    status: 'minimum-only',
    tierStatus: 'minimum-only',
    evaluatedTier: 'minimum',
    meetsRecommended: false,
    meetsMinimum: true,
    headline: 'Meets Minimum Only',
    shortBadge: 'Min Only',
    summaryText: `Only Minimum specs are listed (${minPassed.map((r) => r.label).slice(0, 3).join(', ')}); Recommended specs unavailable.`,
    weakComponents: [],
    weakLabels: [],
    rows: minEval.rows,
    hasRequirements: true,
    hasRecommendedTier: false,
    hasMinimumTier: true,
  };
}
