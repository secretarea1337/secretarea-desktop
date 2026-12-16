function classifyAmdArchitecture(modelName) {
  const name = String(modelName || '').toLowerCase();
  if (!name) {
    return { family: null, rdnaGen: 0, isIntegrated: false };
  }

  // RDNA 4 — RX 9000 series (e.g., RX 9070 XT, RX 9070, RX 9060)
  if (/\brx\s*90\d{2}\b/i.test(name) || /\bradeon\s*ai\s*pro\b/i.test(name)) {
    return { family: 'RDNA 4 (RX 9000 Series)', rdnaGen: 4, isIntegrated: false };
  }
  // RDNA 3.5 integrated (Radeon 890M, 880M, 860M, 840M, 8060S, 8050S)
  if (/\b8[4689]0m\b/i.test(name) || /\b80[56]0s\b/i.test(name)) {
    return { family: 'RDNA 3.5 (Integrated Ryzen AI)', rdnaGen: 3.5, isIntegrated: true };
  }
  // RDNA 3 — RX 7000 discrete + 780M/760M/740M iGPU / Ryzen Z1
  if (/\brx\s*7\d{3}\b/i.test(name) || /\bpro\s*w7\d{3}\b/i.test(name)) {
    return { family: 'RDNA 3 (RX 7000 Series)', rdnaGen: 3, isIntegrated: false };
  }
  if (/\b7[468]0m\b/i.test(name) || /\bz1(?:\s*extreme)?\b/i.test(name)) {
    return { family: 'RDNA 3 (Integrated)', rdnaGen: 3, isIntegrated: true };
  }
  // RDNA 2 — RX 6000 discrete + 680M/660M/610M/Radeon Graphics iGPU
  if (/\brx\s*6\d{3}\b/i.test(name) || /\bpro\s*w6\d{3}\b/i.test(name)) {
    return { family: 'RDNA 2 (RX 6000 Series)', rdnaGen: 2, isIntegrated: false };
  }
  if (/\b6[168]0m\b/i.test(name) || /\bradeon\s*tm\s*graphics\b/i.test(name)) {
    return { family: 'RDNA 2 (Integrated)', rdnaGen: 2, isIntegrated: true };
  }
  // RDNA 1 — RX 5000 series
  if (/\brx\s*5\d{3}\b/i.test(name) || /\bpro\s*w5\d{3}\b/i.test(name)) {
    return { family: 'RDNA 1 (RX 5000 Series)', rdnaGen: 1, isIntegrated: false };
  }
  // Vega discrete / integrated APU
  if (/\bvega\b/i.test(name) || /\bradeon\s*vii\b/i.test(name)) {
    return { family: 'Vega', rdnaGen: 0.5, isIntegrated: !/\b(56|64|vii|frontier)\b/i.test(name) };
  }
  // Polaris (GCN 4) — RX 400 / 500 / PRO WX
  if (/\brx\s*[45]\d{2}x?\b/i.test(name) || /\bpro\s*wx\s*[234579]100\b/i.test(name)) {
    return { family: 'Polaris (GCN 4 · RX 400/500)', rdnaGen: 0.4, isIntegrated: false };
  }
  // GCN 1–3 — R5 / R7 / R9 / Fury / HD 7000 / HD 8000
  if (
    /\br[579]\s*(?:[23]\d{2}|fury|nano)\b/i.test(name) ||
    /\bhd\s*[78]\d{3}\b/i.test(name) ||
    /\bfirepro\s*w\d{4}\b/i.test(name)
  ) {
    return { family: 'GCN 1–3 (HD 7000 / R7 / R9)', rdnaGen: 0.2, isIntegrated: false };
  }
  // TeraScale — Legacy HD 2000–6000
  if (/\bhd\s*[2-6]\d{3}\b/i.test(name)) {
    return { family: 'TeraScale (Legacy HD 2000–6000)', rdnaGen: 0.1, isIntegrated: false };
  }
  // Generic "AMD Radeon(TM) Graphics" integrated APU label
  if (name.includes('radeon') && name.includes('graphics') && !/\brx\b/i.test(name)) {
    return { family: 'AMD Radeon Integrated Graphics', rdnaGen: 1, isIntegrated: true };
  }

  return { family: 'AMD Radeon', rdnaGen: 0.2, isIntegrated: false };
}

function buildAmdProfile({ gpu, displayInfo, driverVersion }) {
  const model = gpu?.model || null;
  const arch = classifyAmdArchitecture(model);
  const vrrActive = displayInfo?.vrrActive ?? null;
  const vrrSupported = displayInfo?.vrrSupported ?? null;
  const hasRdna4 = arch.rdnaGen >= 4;
  const hasRdna3Plus = arch.rdnaGen >= 3;
  const hasRdna2Plus = arch.rdnaGen >= 2;
  const hasRdna1Plus = arch.rdnaGen >= 1;
  const hasGcnOrNewer = arch.rdnaGen >= 0.2;
  const effectiveDriver = driverVersion || gpu?.driverVersion || null;

  const features = [
    {
      id: 'amd-fsr-upscaling',
      name: 'AMD FSR Upscaling (FSR 3.1 / FSR 4.1)',
      vendor: 'AMD',
      status: 'requires_game_integration',
      hardwareSupported: true,
      activeState: null,
      detail: hasRdna4
        ? 'RDNA 4 ML-accelerated FSR 4 / 4.1 supported. Shader-based FSR 1/2/3.1 also supported; requires game integration.'
        : 'Shader-based FSR 1/2/3/3.1 supported across Radeon GPUs (HD/RX/RDNA). ML-based FSR 4.1 requires RDNA 4 (RX 9000 Series).',
    },
    {
      id: 'amd-fsr-fg',
      name: 'AMD FSR Frame Generation',
      vendor: 'AMD',
      status: hasGcnOrNewer ? 'requires_game_integration' : 'unsupported',
      hardwareSupported: hasGcnOrNewer,
      activeState: null,
      detail: hasGcnOrNewer
        ? 'Asynchronous compute Frame Generation (FSR 3 / 3.1 FG) supported in enabled DX12/Vulkan titles.'
        : 'Requires AMD GCN architecture (HD 7000) or newer.',
    },
    {
      id: 'amd-afmf',
      name: 'AMD Fluid Motion Frames 2.1 (AFMF 2.1)',
      vendor: 'AMD',
      status: hasRdna2Plus ? (effectiveDriver ? 'supported' : 'requires_driver_or_sdk') : 'unsupported',
      hardwareSupported: hasRdna2Plus,
      activeState: null,
      detail: hasRdna2Plus
        ? 'Driver-level frame generation supported on RDNA 2/3/3.5/4 via AMD Software: Adrenalin Edition.'
        : 'Requires AMD RDNA 2 (RX 6000 / Radeon 680M+) or newer.',
    },
    {
      id: 'amd-fsr-ray-regen',
      name: 'AMD FSR Ray Regeneration',
      vendor: 'AMD',
      status: hasRdna4 ? 'requires_game_integration' : 'unsupported',
      hardwareSupported: hasRdna4,
      activeState: null,
      detail: hasRdna4
        ? 'ML Ray Regeneration hardware supported on RDNA 4. Requires FSR 4+ game support.'
        : 'ML Ray Regeneration requires AMD RDNA 4 architecture (RX 9000 Series).',
    },
    {
      id: 'amd-fsr-radiance-caching',
      name: 'AMD FSR Radiance Caching',
      vendor: 'AMD',
      status: hasRdna4 ? 'requires_game_integration' : 'unsupported',
      hardwareSupported: hasRdna4,
      activeState: null,
      detail: hasRdna4
        ? 'Neural Radiance Caching ready on RDNA 4. Requires game SDK integration.'
        : 'Requires AMD RDNA 4 neural compute architecture.',
    },
    {
      id: 'amd-anti-lag-2',
      name: 'AMD Anti-Lag / Anti-Lag 2',
      vendor: 'AMD',
      status: hasRdna1Plus ? 'requires_game_integration' : arch.rdnaGen >= 0.4 ? 'supported' : 'unsupported',
      hardwareSupported: arch.rdnaGen >= 0.4,
      activeState: null,
      detail: hasRdna1Plus
        ? 'RDNA 1+ supports Anti-Lag driver mode and Anti-Lag 2 SDK latency pacing in supported games.'
        : arch.rdnaGen >= 0.4
        ? 'Driver-level Radeon Anti-Lag supported on Polaris / Vega GPUs; Anti-Lag 2 SDK requires RDNA+.'
        : 'Requires AMD Polaris (RX 400/500) or newer.',
    },
    {
      id: 'amd-radeon-chill-boost',
      name: 'AMD Radeon Boost & Chill',
      vendor: 'AMD',
      status: arch.rdnaGen >= 0.4 ? (effectiveDriver ? 'supported' : 'requires_driver_or_sdk') : 'unsupported',
      hardwareSupported: arch.rdnaGen >= 0.4,
      activeState: null,
      detail:
        arch.rdnaGen >= 0.4
          ? 'Dynamic resolution scaling (Boost) and thermal/power frame pacing (Chill) configurable in AMD Adrenalin.'
          : 'Requires Polaris / Vega or newer Radeon architecture.',
    },
    {
      id: 'amd-rsr',
      name: 'AMD Radeon Super Resolution (RSR)',
      vendor: 'AMD',
      status: hasRdna1Plus ? (effectiveDriver ? 'supported' : 'requires_driver_or_sdk') : 'unsupported',
      hardwareSupported: hasRdna1Plus,
      activeState: null,
      detail: hasRdna1Plus
        ? 'Driver-level spatial upscaling supported on RX 5000 / RDNA+ via AMD Adrenalin.'
        : 'Requires AMD RDNA 1 (RX 5000) or newer.',
    },
    {
      id: 'amd-freesync',
      name: 'AMD FreeSync',
      vendor: 'AMD',
      status: vrrActive === true ? 'active' : vrrSupported === true ? 'supported' : 'unavailable',
      hardwareSupported: hasGcnOrNewer,
      activeState: vrrActive,
      detail:
        vrrActive === true
          ? 'Adaptive Sync / VRR active on connected display.'
          : vrrSupported === true
          ? 'VRR display detected. Configure FreeSync in AMD Adrenalin & monitor OSD.'
          : 'Display FreeSync capability requires Windows DXGI / EDID VRR exposure.',
    },
    {
      id: 'amd-sam',
      name: 'AMD Smart Access Memory (SAM)',
      vendor: 'AMD',
      status: hasRdna1Plus ? 'supported' : 'unsupported',
      hardwareSupported: hasRdna1Plus,
      activeState: null,
      detail: hasRdna1Plus
        ? 'RDNA+ supports Resizable BAR / SAM when enabled in motherboard BIOS (Above 4G Decoding + ReBAR).'
        : 'Requires AMD RDNA (RX 5000+) GPU and compatible CPU/motherboard.',
    },
    {
      id: 'amd-hypr-rx',
      name: 'AMD HYPR-RX',
      vendor: 'AMD',
      status: hasRdna2Plus ? (effectiveDriver ? 'supported' : 'requires_driver_or_sdk') : 'unsupported',
      hardwareSupported: hasRdna2Plus,
      activeState: null,
      detail: hasRdna3Plus
        ? 'Full one-click Adrenalin tuning stack (Anti-Lag + Boost + RSR + AFMF 2.1) supported on RDNA 3+.'
        : hasRdna2Plus
        ? 'HYPR-RX Eco / profile tuning supported on RDNA 2 (RX 6000 Series).'
        : 'HYPR-RX stack requires AMD RDNA 2 (RX 6000) or newer.',
    },
    {
      id: 'amd-ray-tracing',
      name: 'Hardware Ray Tracing',
      vendor: 'AMD',
      status: hasRdna2Plus ? 'requires_game_integration' : 'unsupported',
      hardwareSupported: hasRdna2Plus,
      activeState: null,
      detail: hasRdna2Plus
        ? 'Ray Accelerators present (RDNA 2+). Active per-game when Ray Tracing is enabled.'
        : 'Requires AMD RDNA 2 (RX 6000) or newer for hardware Ray Accelerators.',
    },
    {
      id: 'amd-av1-encode',
      name: 'AV1 Hardware Encode (VCN 4/5)',
      vendor: 'AMD',
      status: hasRdna3Plus ? 'supported' : 'unsupported',
      hardwareSupported: hasRdna3Plus,
      activeState: null,
      detail: hasRdna4
        ? 'VCN 5.0 enhanced AV1 B-frame hardware encoder detected (RX 9000 Series).'
        : hasRdna3Plus
        ? 'VCN 4.0 AV1 hardware encoder detected (RDNA 3 / 3.5).'
        : 'AV1 hardware encode requires RDNA 3 (RX 7000) or newer.',
    },
  ];

  return {
    gpuId: gpu?.id || 'amd',
    model,
    vendor: 'AMD',
    architecture: arch.family,
    driverVersion: effectiveDriver,
    resizableBarActive: null,
    isIntegrated: arch.isIntegrated,
    features,
  };
}

module.exports = {
  classifyAmdArchitecture,
  buildAmdProfile,
};
