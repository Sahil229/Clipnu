import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function loadTsModule(relPath) {
  const fullPath = path.resolve(relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  let transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  transpiled = transpiled.replace(/import\.meta\.env/g, '({ DEV: false })');

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const base = path.dirname(fullPath);
      const resolved = path.resolve(base, specifier);
      if (resolved.endsWith('detector')) {
        return {
          youtubeDetector: {
            init: () => {},
            getState: () => ({
              isYouTube: false,
              isVideoPage: false,
              isPlayerAvailable: false,
              isMetadataLoaded: false,
              videoId: null,
              title: '',
              thumbnailUrl: null,
              currentTime: 0,
              duration: 0,
              isPlaying: false,
            }),
            subscribeState: () => () => {},
          },
        };
      }
      if (fs.existsSync(resolved + '.ts')) {
        return loadTsModule(path.relative(process.cwd(), resolved + '.ts'));
      }
      if (fs.existsSync(resolved)) {
        return loadTsModule(path.relative(process.cwd(), resolved));
      }
    }
    return {};
  };

  new Function('exports', 'require', 'module', transpiled)(mod.exports, localRequire, mod);
  return mod.exports;
}

console.log('--- Clipki M4 Multi-Platform (YouTube, Twitch & Kick) Tests ---');

const adapter = loadTsModule('src/content/platformAdapter.ts');
const capabilities = loadTsModule('src/shared/capabilities.ts');

// Test 1: Platform hostname & URL detection
{
  assert.equal(adapter.detectPlatformFromHostname('www.youtube.com'), 'youtube');
  assert.equal(adapter.detectPlatformFromHostname('www.twitch.tv'), 'twitch');
  assert.equal(adapter.detectPlatformFromHostname('clips.twitch.tv'), 'twitch');
  assert.equal(adapter.detectPlatformFromHostname('kick.com'), 'kick');
  assert.equal(adapter.detectPlatformFromHostname('www.kick.com'), 'kick');
  assert.equal(adapter.detectPlatformFromHostname('example.com'), 'unsupported');

  assert.equal(adapter.isSupportedPlatformUrl('https://www.youtube.com/watch?v=abc'), true);
  assert.equal(adapter.isSupportedPlatformUrl('https://www.twitch.tv/shroud'), true);
  assert.equal(adapter.isSupportedPlatformUrl('https://kick.com/xqc'), true);
  assert.equal(adapter.isSupportedPlatformUrl('https://vimeo.com/123'), false);
  console.log('Test 1 (Hostname & supported platform URL detection): PASS');
}

// Test 2: YouTube, Twitch & Kick route parsing (live, VOD, clip & non-video exclusion)
{
  const ytWatch = adapter.parsePlatformRoute('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(ytWatch.isVideoPage, true);
  assert.equal(ytWatch.routeKind, 'watch');

  const twLive = adapter.parsePlatformRoute('https://www.twitch.tv/kaicenat');
  assert.equal(twLive.platform, 'twitch');
  assert.equal(twLive.isVideoPage, true);
  assert.equal(twLive.routeKind, 'live');

  const twVod = adapter.parsePlatformRoute('https://www.twitch.tv/videos/123456789');
  assert.equal(twVod.isVideoPage, true);
  assert.equal(twVod.routeKind, 'vod');

  const twClip = adapter.parsePlatformRoute('https://www.twitch.tv/shroud/clip/FastClipName');
  assert.equal(twClip.isVideoPage, true);
  assert.equal(twClip.routeKind, 'clip');

  const twDir = adapter.parsePlatformRoute('https://www.twitch.tv/directory/category/valorant');
  assert.equal(twDir.isVideoPage, false);

  const kickLive = adapter.parsePlatformRoute('https://kick.com/adinross');
  assert.equal(kickLive.platform, 'kick');
  assert.equal(kickLive.isVideoPage, true);
  assert.equal(kickLive.routeKind, 'live');

  const kickVod = adapter.parsePlatformRoute('https://kick.com/video/abcd-1234');
  assert.equal(kickVod.isVideoPage, true);
  assert.equal(kickVod.routeKind, 'vod');

  const kickBrowse = adapter.parsePlatformRoute('https://kick.com/browse');
  assert.equal(kickBrowse.isVideoPage, false);

  console.log('Test 2 (Live, VOD, clip routes & non-video exclusions): PASS');
}

// Test 3: Free vs Pro multi-platform gating
{
  assert.equal(capabilities.FREE_CAPABILITIES.canUseMultiPlatform, false);
  assert.equal(capabilities.PRO_CAPABILITIES.canUseMultiPlatform, true);
  const prod = capabilities.resolveCapabilities({ isDev: false, devOverridePlan: 'pro' });
  assert.equal(prod.canUseMultiPlatform, false);
  console.log('Test 3 (Free YouTube-only vs Pro Twitch/Kick gating): PASS');
}

// Test 4: Manifest, background, videoBounds, OverlayApp & protected files check
{
  const manifest = JSON.parse(fs.readFileSync(path.resolve('manifest.json'), 'utf8'));
  const matches = manifest.content_scripts[0].matches;
  assert.ok(matches.includes('https://www.youtube.com/*'));
  assert.ok(matches.includes('https://www.twitch.tv/*'));
  assert.ok(matches.includes('https://kick.com/*'));

  const bgSrc = fs.readFileSync(path.resolve('src/background/index.ts'), 'utf8');
  assert.ok(bgSrc.includes('isSupportedPlatformUrl'));
  assert.ok(bgSrc.includes('SUPPORTED_TAB_URL_PATTERNS'));

  const boundsSrc = fs.readFileSync(path.resolve('src/content/videoBounds.ts'), 'utf8');
  assert.ok(boundsSrc.includes('.video-player__container video'));
  assert.ok(boundsSrc.includes('video.vjs-tech'));

  const overlaySrc = fs.readFileSync(path.resolve('src/overlay/OverlayApp.tsx'), 'utf8');
  assert.ok(overlaySrc.includes('platformAdapter'));
  assert.ok(overlaySrc.includes('capabilities.canUseMultiPlatform'));
  assert.ok(overlaySrc.includes('mediaKeys'));

  console.log('Test 4 (Manifest, background, videoBounds, DRM & gating integration): PASS');
}
