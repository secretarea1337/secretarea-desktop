import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppErrorBoundary } from '../src/components/AppErrorBoundary.tsx';
import { AppBootLoader, AppleSignatureMark } from '../src/components/reload/AppBootLoader.tsx';
import {
  playReloadCompleteSound,
  playReloadStageSound,
  playReloadStartSound,
  wasRecentlyReloaded,
} from '../src/components/reload/reloadAudio.ts';
import { getTranslations } from '../src/i18n/translations.ts';

const HOOK_NAMES = new Set([
  'useState',
  'useEffect',
  'useLayoutEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useReducer',
  'useContext',
  'useId',
  'useTransition',
  'useDeferredValue',
  'useImperativeHandle',
  'useSyncExternalStore',
]);

/**
 * Strips comments and string/template literals cleanly so brace/keyword scanning
 * inside TSX files only inspects executable control flow and calls.
 */
function stripCommentsAndStrings(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += quote;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '\n') out += '\n';
        i++;
      }
      out += quote;
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function assertNoHooksAfterEarlyReturn(filePath: string, exportComponentName: string) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const code = stripCommentsAndStrings(raw);

  const fnMatch = new RegExp(`export\\s+(?:default\\s+)?function\\s+${exportComponentName}\\b`).exec(code);
  assert.ok(fnMatch, `Expected exported function ${exportComponentName} in ${filePath}`);

  // Walk balanced params (...) then enter component body {
  let idx = code.indexOf('(', fnMatch.index);
  assert.ok(idx >= 0);
  let parenDepth = 0;
  for (; idx < code.length; idx++) {
    if (code[idx] === '(') parenDepth++;
    else if (code[idx] === ')') {
      parenDepth--;
      if (parenDepth === 0) break;
    }
  }
  const bodyStart = code.indexOf('{', idx);
  assert.ok(bodyStart >= 0);

  // Scan component body tracking brace depth (depth === 1 is component's top-level statements)
  // Also skip inside nested function/arrow bodies by marking nested depth threshold when '=>' or 'function ' opens '{'.
  let depth = 1;
  let seenTopReturnLine: number | null = null;
  let line = code.slice(0, bodyStart).split('\n').length;
  let nestedFnDepth: number | null = null;
  let pendingFnBody = false;

  for (let i = bodyStart + 1; i < code.length && depth > 0; i++) {
    const ch = code[i];
    if (ch === '\n') {
      line++;
      continue;
    }

    if (ch === '=' && code[i + 1] === '>') {
      pendingFnBody = true;
      i++;
      continue;
    }

    if (ch === '{') {
      depth++;
      if (pendingFnBody) {
        if (nestedFnDepth === null) nestedFnDepth = depth;
        pendingFnBody = false;
      }
      continue;
    }
    if (ch === '}') {
      if (nestedFnDepth !== null && depth === nestedFnDepth) {
        nestedFnDepth = null;
      }
      depth--;
      continue;
    }

    if (ch === ';' && pendingFnBody) {
      pendingFnBody = false;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < code.length && /[A-Za-z0-9_$]/.test(code[end])) end++;
      const word = code.slice(i, end);

      if (word === 'function') {
        pendingFnBody = true;
      } else if (nestedFnDepth === null) {
        // Inside top-level component render flow (if blocks / top-level statements)
        if (word === 'return' && depth <= 2) {
          if (seenTopReturnLine === null) {
            seenTopReturnLine = line;
          }
        } else if (seenTopReturnLine !== null && HOOK_NAMES.has(word)) {
          let lookahead = end;
          while (lookahead < code.length && /\s/.test(code[lookahead])) lookahead++;
          if (code[lookahead] === '(') {
            assert.fail(
              `${exportComponentName} calls React hook ${word}() at line ${line} after an early return at line ${seenTopReturnLine} — this causes a blank screen when desktop settings transition onboardingPhase.`
            );
          }
        }
      }

      i = end - 1;
    }
  }

  assert.ok(seenTopReturnLine !== null, `Expected return statement inside ${exportComponentName}`);
}

test('App and FirstLaunchOnboarding declare all React hooks unconditionally before any early return', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  assertNoHooksAfterEarlyReturn(path.join(repoRoot, 'src', 'App.tsx'), 'App');
  assertNoHooksAfterEarlyReturn(
    path.join(repoRoot, 'src', 'components', 'FirstLaunchOnboarding.tsx'),
    'FirstLaunchOnboarding'
  );
  assertNoHooksAfterEarlyReturn(
    path.join(repoRoot, 'src', 'components', 'reload', 'AppBootLoader.tsx'),
    'AppBootLoader'
  );
  assertNoHooksAfterEarlyReturn(
    path.join(repoRoot, 'src', 'components', 'reload', 'AppBootLoader.tsx'),
    'AppleSignatureMark'
  );
});

test('AppErrorBoundary renders children cleanly and formats fallback state on render errors', () => {
  const okHtml = renderToStaticMarkup(
    React.createElement(
      AppErrorBoundary,
      null,
      React.createElement('div', null, 'SecretArea Ready')
    )
  );
  assert.match(okHtml, /SecretArea Ready/);

  const errorState = AppErrorBoundary.getDerivedStateFromError(
    new Error('Rendered more hooks than during the previous render')
  );
  assert.equal(errorState.hasError, true);
  assert.match(errorState.message, /Rendered more hooks/);

  const boundaryInstance = new AppErrorBoundary({ children: null });
  boundaryInstance.state = errorState;
  const fallbackHtml = renderToStaticMarkup(boundaryInstance.render() as React.ReactElement);
  assert.match(fallbackHtml, /SecretArea could not render this view/);
  assert.match(fallbackHtml, /Reload SecretArea/);
});

test('AppBootLoader & AppleSignatureMark render SVG signature, orbital rings, 4 locales, and Node-safe audio/guard', () => {
  const html = renderToStaticMarkup(
    React.createElement(AppBootLoader, {
      isOpen: true,
      appName: 'SecretArea',
      signature: 'Internet For EveryOne',
      soundEnabled: false,
      reducedMotion: true,
      onComplete: () => {},
    })
  );
  assert.match(html, /Internet For EveryOne/);
  assert.match(html, /viewBox="0 0 760 156"/);
  assert.match(html, /M 142 124 C 248 106, 472 138, 618 112/);
  assert.match(html, /Connecting/);
  assert.match(html, /animate-boot-sheen/);

  const sigHtml = renderToStaticMarkup(
    React.createElement(AppleSignatureMark, {
      text: 'Internet For EveryOne',
      reducedMotion: true,
    })
  );
  assert.match(sigHtml, /Internet For EveryOne/);

  for (const lang of ['en', 'fr', 'es', 'ar'] as const) {
    const tr = getTranslations(lang);
    assert.ok(tr.topbar.reloadApp.length > 0, `Missing topbar.reloadApp for ${lang}`);
    assert.ok(tr.reloadPage.settingsRowTitle.length > 0, `Missing reloadPage.settingsRowTitle for ${lang}`);
    assert.ok(tr.reloadPage.connectingLabel.length > 0, `Missing reloadPage.connectingLabel for ${lang}`);
    assert.ok(tr.reloadPage.syncingLabel.length > 0, `Missing reloadPage.syncingLabel for ${lang}`);
    assert.ok(tr.reloadPage.readyLabel.length > 0, `Missing reloadPage.readyLabel for ${lang}`);
  }

  assert.equal(wasRecentlyReloaded(6000), false);
  assert.doesNotThrow(() => {
    playReloadStartSound({ enabled: false, volume: 0.5 });
    playReloadStageSound({ enabled: true, volume: 0.7 });
    playReloadCompleteSound({ enabled: true, volume: 0.7 });
  });
});
