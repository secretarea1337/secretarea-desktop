/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';

import { extractArabicDlcs, extractMirrors, normalizeRow } from '../src/utils/parsers.ts';
import type { RawSheetRow } from '../src/types.ts';

test('extractMirrors preserves Magnet link notes across straight, smart, leading, and unmatched quotes', () => {
  const row: RawSheetRow = {
    name: 'Grand Theft Auto VI',
    full: 'magnet:?xt=urn:btih:00D484B844&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce "FitGirl Magnet File"',
    'µTorrent': 'magnet:?xt=urn:btih:AABBCC1122“Smart Quoted Note”',
    'skidrow 1': 'magnet:?xt=urn:btih:EN45FKNCIUPTH7ZQGVQPPNPLYHBKPLGM&dn=GTA.6 "This Version Not Stable"',
    part2: 'Leading note magnet:?xt=urn:btih:1234567890abcdef "4K Videos Add-on',
  };

  const { mirrors, primaryMagnet } = extractMirrors(row, 'game');
  assert.ok(primaryMagnet?.startsWith('magnet:?xt=urn:btih:00D484B844'));

  const fullMirror = mirrors.find((m) => m.label === 'Magnet Link');
  assert.equal(fullMirror?.isMagnet, true);
  assert.equal(fullMirror?.note, 'FitGirl Magnet File');

  const torrentMirror = mirrors.find((m) => m.label === 'Torrent Magnet');
  assert.equal(torrentMirror?.isMagnet, true);
  assert.equal(torrentMirror?.note, 'Smart Quoted Note');

  const skidrowMirror = mirrors.find((m) => m.label === 'Skidrow #1');
  assert.equal(skidrowMirror?.isMagnet, true);
  assert.equal(skidrowMirror?.note, 'This Version Not Stable');

  const part2Mirror = mirrors.find((m) => m.label === 'Part 2 (Backup)');
  assert.equal(part2Mirror?.isMagnet, true);
  assert.equal(part2Mirror?.note, 'Leading note · 4K Videos Add-on');
});

test('extractMirrors parses secretarea01..03 into SecretArea group with notes and skips placeholder text', () => {
  const row: RawSheetRow = {
    name: 'Grand Theft Auto VI',
    secretarea01:
      'magnet:?xt=urn:btih:465d6a0eac381e68ca77115f44f19f0c968b9590&tr=udp://open.tracker.cl:1337/announce "Xbox File Without .exe"',
    secretarea02:
      'https://www.mediafire.com/file/e5yoowfse8hakcm/game_scarlett_master.exe/file "please download Xbox file first, this\'s .exe file so need to download Xbox files first"',
    secretarea03: 'test',
  };

  const { mirrors } = extractMirrors(row, 'game');
  const secretAreaMirrors = mirrors.filter((m) => m.group === 'SecretArea');
  assert.equal(secretAreaMirrors.length, 2);

  assert.equal(secretAreaMirrors[0].label, 'SecretArea 01');
  assert.equal(secretAreaMirrors[0].isMagnet, true);
  assert.equal(secretAreaMirrors[0].note, 'Xbox File Without .exe');

  assert.equal(secretAreaMirrors[1].label, 'SecretArea 02');
  assert.equal(secretAreaMirrors[1].isMagnet, false);
  assert.match(secretAreaMirrors[1].url, /^https:\/\/www\.mediafire\.com\//);
  assert.equal(
    secretAreaMirrors[1].note,
    "please download Xbox file first, this's .exe file so need to download Xbox files first"
  );
});

test('extractArabicDlcs maps DLC 1..3 to steam/xbox/playstation and DLC 4+ to secretarea while ignoring non-URLs', () => {
  const row: RawSheetRow = {
    id: 42,
    name: 'Example Arabic Pack Game',
    'DLC 1': 'https://example.com/steam-ar "Steam version only"',
    'DLC 2': 'https://example.com/xbox-ar',
    'DLC 3': 'https://example.com/ps-ar',
    'DLC 4': 'https://vitranslator.app/ar/',
    'DLC 5': 'magnet:?xt=urn:btih:abcdef123456 "All-in-one mirror"',
    'DLC 6': 'test',
  };

  const dlcs = extractArabicDlcs(row);
  assert.equal(dlcs.length, 5);

  assert.deepEqual(
    dlcs.map((d) => ({ label: d.label, platform: d.platform, isMagnet: d.isMagnet })),
    [
      { label: 'DLC 1', platform: 'steam', isMagnet: false },
      { label: 'DLC 2', platform: 'xbox', isMagnet: false },
      { label: 'DLC 3', platform: 'playstation', isMagnet: false },
      { label: 'DLC 4', platform: 'secretarea', isMagnet: false },
      { label: 'DLC 5', platform: 'secretarea', isMagnet: true },
    ]
  );
  assert.equal(dlcs[0].note, 'Steam version only');
  assert.equal(dlcs[4].note, 'All-in-one mirror');

  const normalized = normalizeRow(row, 'game', 0);
  assert.equal(normalized.arabicDlcs?.length, 5);
});
