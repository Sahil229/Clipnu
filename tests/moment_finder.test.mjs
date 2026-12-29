import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const repoRoot = process.cwd();
const moduleCache = new Map();

function loadTsModule(relPath) {
  const absPath = path.resolve(repoRoot, relPath);
  if (moduleCache.has(absPath)) {
    return moduleCache.get(absPath).exports;
  }

  const source = fs.readFileSync(absPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: absPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText.replace(/import\.meta\.env/g, '({ DEV: false })');

  const moduleObj = { exports: {} };
  moduleCache.set(absPath, moduleObj);

  const localRequire = (specifier) => {
    if (specifier === 'react') {
      return { default: { createElement: () => null }, createElement: () => null };
    }
    if (specifier.startsWith('.')) {
      const candidate = path.resolve(path.dirname(absPath), specifier);
      const tsFile = candidate.endsWith('.ts')
        ? candidate
        : candidate.endsWith('.tsx')
        ? candidate
        : fs.existsSync(`${candidate}.ts`)
        ? `${candidate}.ts`
        : `${candidate}.tsx`;
      if (fs.existsSync(tsFile)) {
        return loadTsModule(path.relative(repoRoot, tsFile));
      }
      if (fs.existsSync(path.join(candidate, 'index.ts'))) {
        return loadTsModule(path.relative(repoRoot, path.join(candidate, 'index.ts')));
      }
    }
    throw new Error(`Unsupported require in test loader: ${specifier} (from ${relPath})`);
  };

  const wrapped = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) {\n${transpiled}\n})`,
    { filename: absPath }
  );
  wrapped(moduleObj.exports, localRequire, moduleObj, absPath, path.dirname(absPath));
  return moduleObj.exports;
}

const {
  parseTranscriptTimestamp,
  classifyMediaForMomentFinder,
  extractYouTubeTranscriptFromRoot,
  extractFromHtmlTextTracks,
  findYouTubeTranscriptToggleButton,
  extractTranscriptForCurrentMedia,
} = loadTsModule('src/content/transcriptExtractor.ts');

const { findTopMoments } = loadTsModule('src/ai/momentFinder.ts');
const { analyzeSpeechForMotion } = loadTsModule('src/ai/speechIntelligence.ts');
const { AnalysisJobCoordinator, isJobCancelledError } = loadTsModule('src/ai/jobCancellation.ts');
const {
  executeMomentFinderJob,
  clampMomentBounds,
  getSelectedMomentPayload,
  MomentPreviewController,
} = loadTsModule('src/overlay/MomentFinderPanel.tsx');
const {
  detectLiveDvrRange,
  encodeFloat32Base64,
  decodeFloat32Base64,
  transcribeMediaFallback,
} = loadTsModule('src/ai/localMediaTranscriber.ts');

// Minimal DOM mock for testing extractYouTubeTranscriptFromRoot
function makeMockElement({ selectorMatches = [], textContent = '', children = {} } = {}) {
  return {
    textContent,
    querySelector(selector) {
      for (const part of selector.split(',').map((s) => s.trim())) {
        if (children[part]) return children[part];
      }
      return null;
    },
    querySelectorAll(selector) {
      const results = [];
      for (const part of selector.split(',').map((s) => s.trim())) {
        if (selectorMatches[part]) results.push(...selectorMatches[part]);
        else if (children[part]) results.push(children[part]);
      }
      return results;
    },
  };
}

function makeMockYouTubeRoot(rows) {
  const segEls = rows.map((row) => {
    const children = {};
    if (row.ts !== undefined) {
      children['.segment-timestamp'] = makeMockElement({ textContent: row.ts });
    }
    if (row.text !== undefined) {
      children['.segment-text'] = makeMockElement({ textContent: row.text });
    }
    return makeMockElement({ children });
  });

  return {
    querySelectorAll(selector) {
      if (selector.includes('ytd-transcript-segment-renderer')) {
        return segEls;
      }
      return [];
    },
  };
}

function runTests() {
  // 1. Transcript timestamp parsing
  assert.equal(parseTranscriptTimestamp('0:00'), 0);
  assert.equal(parseTranscriptTimestamp('05:12'), 312);
  assert.equal(parseTranscriptTimestamp('1:04:20'), 3860);
  assert.equal(parseTranscriptTimestamp(' 12:34 '), 754);
  assert.equal(parseTranscriptTimestamp('05:65'), null, 'Seconds >= 60 should be rejected');
  assert.equal(parseTranscriptTimestamp('1:61:00'), null, 'Minutes >= 60 should be rejected');
  assert.equal(parseTranscriptTimestamp('-1:20'), null, 'Negative timestamps should be rejected');
  assert.equal(parseTranscriptTimestamp('abc'), null);
  assert.equal(parseTranscriptTimestamp(null), null);

  // 2. YouTube DOM transcript extraction & missing/malformed timestamps
  const mockRoot = makeMockYouTubeRoot([
    { ts: '0:05', text: 'Welcome everyone to the show.' },
    { ts: 'bad-ts', text: 'This segment has a broken timestamp and must be skipped.' },
    { ts: '0:15', text: '' }, // Empty text skipped
    { ts: undefined, text: 'Missing timestamp skipped.' },
    { ts: '0:20', text: 'Here is the real insight nobody talks about.' },
    { ts: '0:35', text: 'That is why 85% of teams fail in year one.' },
  ]);
  const parsedDom = extractYouTubeTranscriptFromRoot(mockRoot, 50);
  assert.equal(parsedDom.length, 3, 'Only valid timestamp+text segments should remain');
  assert.deepEqual(parsedDom[0], { start: 5, end: 20, text: 'Welcome everyone to the show.' });
  assert.deepEqual(parsedDom[1], { start: 20, end: 35, text: 'Here is the real insight nobody talks about.' });
  assert.deepEqual(parsedDom[2], { start: 35, end: 39, text: 'That is why 85% of teams fail in year one.' });

  // HTML5 TextTrack extraction fallback
  const mockVideo = {
    textTracks: [
      {
        kind: 'captions',
        cues: [
          { startTime: 2, endTime: 6, text: '<b>Hello</b> world\nfrom cues' },
          { startTime: 6, endTime: 10, text: '' },
        ],
      },
    ],
  };
  const trackSegs = extractFromHtmlTextTracks(mockVideo);
  assert.equal(trackSegs.length, 1);
  assert.deepEqual(trackSegs[0], { start: 2, end: 6, text: 'Hello world from cues' });
  assert.deepEqual(extractFromHtmlTextTracks(null), []);

  // 3. Empty transcripts
  const emptyDom = extractYouTubeTranscriptFromRoot(makeMockYouTubeRoot([]));
  assert.deepEqual(emptyDom, []);
  const emptyResult = findTopMoments([]);
  assert.deepEqual(emptyResult.moments, []);
  assert.equal(emptyResult.candidateCount, 0);
  assert.equal(emptyResult.usedAudioSignals, false);

  // 4. Platform classification: prerecorded & completed VODs vs active livestreams
  const ytWatch = classifyMediaForMomentFinder('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
    hasActiveLiveBadge: false,
    duration: 3600,
  });
  assert.equal(ytWatch.kind, 'prerecorded_video');
  assert.equal(ytWatch.isSupported, true);

  const ytShorts = classifyMediaForMomentFinder('https://www.youtube.com/shorts/abc123xyz', {
    hasActiveLiveBadge: false,
    duration: 45,
  });
  assert.equal(ytShorts.kind, 'prerecorded_video');
  assert.equal(ytShorts.isSupported, true);

  // YouTube DVR livestream (finite duration, but active live badge)
  const ytDvrLive = classifyMediaForMomentFinder('https://www.youtube.com/watch?v=live123', {
    hasActiveLiveBadge: true,
    duration: 5400,
  });
  assert.equal(ytDvrLive.kind, 'active_livestream');
  assert.equal(ytDvrLive.isSupported, false);

  // YouTube non-DVR livestream (duration Infinity / 0)
  const ytZeroDur = classifyMediaForMomentFinder('https://www.youtube.com/watch?v=live456', {
    hasActiveLiveBadge: false,
    duration: 0,
  });
  assert.equal(ytZeroDur.kind, 'active_livestream');
  assert.equal(ytZeroDur.isSupported, false);

  // Twitch & Kick VODs vs live channels
  const twitchVod = classifyMediaForMomentFinder('https://www.twitch.tv/videos/2145678901');
  assert.equal(twitchVod.kind, 'completed_vod');
  assert.equal(twitchVod.isSupported, true);

  const twitchClip = classifyMediaForMomentFinder('https://www.twitch.tv/shroud/clip/SomeCoolClip');
  assert.equal(twitchClip.kind, 'completed_vod');
  assert.equal(twitchClip.isSupported, true);

  const twitchLive = classifyMediaForMomentFinder('https://www.twitch.tv/shroud');
  assert.equal(twitchLive.kind, 'active_livestream');
  assert.equal(twitchLive.isSupported, false);

  const kickVod = classifyMediaForMomentFinder('https://kick.com/xqc/videos/vod-98765');
  assert.equal(kickVod.kind, 'completed_vod');
  assert.equal(kickVod.isSupported, true);

  const kickLive = classifyMediaForMomentFinder('https://kick.com/xqc');
  assert.equal(kickLive.kind, 'active_livestream');
  assert.equal(kickLive.isSupported, false);

  const unsupportedSite = classifyMediaForMomentFinder('https://vimeo.com/123456');
  assert.equal(unsupportedSite.kind, 'unsupported');
  assert.equal(unsupportedSite.isSupported, false);

  // 5. Content-interest prioritized over pure engagement-interest + signal types
  const comparisonTranscript = [
    // Window A (0-30s): Pure reaction/laughter noise with little content substance
    { start: 0, end: 10, text: '[laughter] haha omg [cheering] [laughter]' },
    { start: 10, end: 20, text: 'haha lol [laughter] [applause]' },
    { start: 20, end: 30, text: 'oh wow [laughter]' },
    // Neutral filler gap (realistic 10s segments)
    { start: 30, end: 40, text: 'So anyway we walked over to the table and sat down.' },
    { start: 40, end: 50, text: 'Then we looked at the schedule for the afternoon session.' },
    { start: 50, end: 60, text: 'Everything was pretty standard up until that point.' },
    { start: 60, end: 70, text: 'People were taking notes and getting ready for the next topic.' },
    { start: 70, end: 80, text: 'Let us move on to the next slide right here.' },
    // Window B (80-115s): Rich content-interest (Question + Contrast + Metric + Conclusion)
    { start: 80, end: 92, text: 'Why do 90% of founders make this exact mistake when scaling?' },
    { start: 92, end: 104, text: 'Everyone thinks more features help, but actually retention drops 40%.' },
    { start: 104, end: 115, text: 'The bottom line is focus beats volume every single time.' },
  ];
  const ranked = findTopMoments(comparisonTranscript, { maxMoments: 5 });
  assert.equal(ranked.usedAudioSignals, false, 'Must not invent audio signals from text');
  assert.ok(ranked.moments.length >= 1, 'High-content Q&A window should qualify');
  assert.ok(
    ranked.moments[0].start >= 70 && ranked.moments[0].end <= 125,
    `Expected high-content Q&A/conclusion window to rank #1, got ${ranked.moments[0].start}-${ranked.moments[0].end}`
  );
  assert.ok(
    ranked.moments[0].signalTags.includes('Question & answer') ||
      ranked.moments[0].signalTags.includes('Engaging question')
  );
  assert.ok(
    ranked.moments[0].signalTags.includes('Strong conclusion') ||
      ranked.moments[0].signalTags.includes('Surprising contrast')
  );
  assert.ok(ranked.moments[0].title.length > 0 && ranked.moments[0].reason.length > 0);

  // Real audio energy windows integration
  const withAudio = findTopMoments(comparisonTranscript, {
    maxMoments: 5,
    audioEnergyWindows: [
      { start: 80, end: 95, rms: 0.25, peak: 0.40 },
      { start: 95, end: 115, rms: 0.92, peak: 0.99 },
      { start: 0, end: 25, rms: 0.15, peak: 0.25 },
    ],
  });
  assert.equal(withAudio.usedAudioSignals, true);
  assert.ok(withAudio.moments[0].signalTags.includes('Vocal energy peak'));

  // 6. Long 90-minute (5400s) transcript: performance, <= 10 limit, non-overlap, timeline diversity
  const longSegments = [];
  for (let t = 0; t < 5400; t += 6) {
    let text = 'We continued discussing the regular schedule and routine updates for the team.';
    // Inject strong moments across all 4 quartiles of the 90-minute timeline
    if (t === 300 || t === 1620 || t === 2940 || t === 4320 || t === 4980) {
      text = 'Why does everyone think that works? Actually, 75% fail because of this hidden flaw!';
    } else if (t === 306 || t === 1626 || t === 2946 || t === 4326 || t === 4986) {
      text = 'That is why the bottom line is to measure real retention before expanding.';
    } else if (t === 660 || t === 2100 || t === 3600 || t === 4680 || t === 5160) {
      text = 'Wait, nobody expected a 3x jump in two weeks! [laughter] That was insane.';
    }
    longSegments.push({ start: t, end: t + 6, text });
  }

  const startMs = Date.now();
  const longResult = findTopMoments(longSegments);
  const elapsedMs = Date.now() - startMs;

  assert.ok(elapsedMs < 2000, `90-minute analysis should be fast (<2000ms), took ${elapsedMs}ms`);
  assert.ok(longResult.moments.length <= 10 && longResult.moments.length >= 5, `Expected 5..10 moments, got ${longResult.moments.length}`);

  // Verify non-overlap & duplicate prevention
  const sortedByTime = [...longResult.moments].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sortedByTime.length; i++) {
    assert.ok(
      sortedByTime[i].start >= sortedByTime[i - 1].end,
      `Moments must not overlap: [${sortedByTime[i - 1].start}-${sortedByTime[i - 1].end}] vs [${sortedByTime[i].start}-${sortedByTime[i].end}]`
    );
  }

  // Verify timeline diversity (at least 3 of 4 quartiles represented)
  const quartiles = new Set(sortedByTime.map((m) => Math.min(3, Math.floor((m.start / 5400) * 4))));
  assert.ok(quartiles.size >= 3, `Expected moments spread across >=3 quartiles, got ${quartiles.size}`);

  // 7. Job cancellation support
  const coordinator = new AnalysisJobCoordinator();
  const token = coordinator.startJob('moment-finder-test');
  coordinator.cancelAll();
  assert.throws(
    () => findTopMoments(longSegments, { jobToken: token }),
    (err) => isJobCancelledError(err)
  );

  // 8. M1.1 Regression: New YouTube DOM selectors (transcript-segment-view-model)
  const newYtSegments = [
    makeMockElement({
      selectorMatches: {
        '.ytwTranscriptSegmentViewModelTimestamp': makeMockElement({ textContent: '0:04' }),
        'span.ytAttributedStringHost': makeMockElement({ textContent: 'First modern segment.' }),
      },
      children: {
        '.ytwTranscriptSegmentViewModelTimestamp': makeMockElement({ textContent: '0:04' }),
        'span.ytAttributedStringHost': makeMockElement({ textContent: 'First modern segment.' }),
      },
    }),
    makeMockElement({
      children: {
        '.ytwTranscriptSegmentViewModelTimestamp': makeMockElement({ textContent: '0:12' }),
        'span[role="text"]': makeMockElement({ textContent: 'Second modern role text segment.' }),
      },
    }),
    // Malformed timestamp in modern DOM should be skipped safely
    makeMockElement({
      children: {
        '.ytwTranscriptSegmentViewModelTimestamp': makeMockElement({ textContent: 'invalid' }),
        'span[role="text"]': makeMockElement({ textContent: 'Should be skipped.' }),
      },
    }),
  ];
  // Patch querySelectorAll on mock elements to return arrays
  for (const seg of newYtSegments) {
    const origQsa = seg.querySelectorAll.bind(seg);
    seg.querySelectorAll = (sel) => {
      const out = [];
      for (const part of sel.split(',').map((s) => s.trim())) {
        const hit = seg.querySelector(part);
        if (hit) out.push(hit);
      }
      return out.length > 0 ? out : origQsa(sel);
    };
  }
  const modernYtRoot = {
    querySelectorAll(selector) {
      if (selector.includes('transcript-segment-view-model')) {
        return newYtSegments;
      }
      return [];
    },
  };
  const modernParsed = extractYouTubeTranscriptFromRoot(modernYtRoot, 30);
  assert.equal(modernParsed.length, 2, 'Modern YouTube transcript-segment-view-model should parse');
  assert.deepEqual(modernParsed[0], { start: 4, end: 12, text: 'First modern segment.' });
  assert.deepEqual(modernParsed[1], { start: 12, end: 16, text: 'Second modern role text segment.' });

  // 9. M1.1 Regression: Zero moments returned for bland/weak transcript (no backfill)
  const blandTranscript = [];
  for (let t = 0; t < 180; t += 10) {
    blandTranscript.push({
      start: t,
      end: t + 8,
      text: 'we walked down the hallway and looked at the chairs on the left side of the room',
    });
  }
  const blandResult = findTopMoments(blandTranscript);
  assert.equal(blandResult.moments.length, 0, 'Bland transcript must return 0 moments, never backfill');

  // 10. M1.1 Regression: Fewer than 10 returned when only 1 strong moment exists (no backfill)
  const sparseTranscript = [
    ...blandTranscript,
    { start: 200, end: 212, text: 'Why do 90% of teams fail in year one when they skip validation?' },
    { start: 212, end: 224, text: 'The truth is everyone thinks building faster helps, but actually focus wins.' },
    { start: 224, end: 236, text: 'Remember this bottom line: talk to real users before writing code.' },
    { start: 240, end: 250, text: 'then we sat back down and continued reading the notes' },
  ];
  const sparseResult = findTopMoments(sparseTranscript);
  assert.ok(
    sparseResult.moments.length >= 1 && sparseResult.moments.length < 10,
    `Expected 1..9 moments (never padded to 10), got ${sparseResult.moments.length}`
  );
  assert.ok(sparseResult.moments.every((m) => m.score >= 0.48));

  // 11. M1.1 Regression: Intro, outro, and sponsor/promo false positives penalized + gapped active speech WPM
  const promoIntroOutroTranscript = [
    { start: 0, end: 12, text: 'Welcome to the show! Thank you so much for watching today.' },
    { start: 12, end: 24, text: 'Before we start, like and subscribe and hit the bell!' },
    // Large 1800s gap to verify active-speech globalWpm is not distorted by timeline gaps
    { start: 1800, end: 1812, text: 'This episode is sponsored by AcmeCloud. Use promo code CLIPKI for 20% off!' },
    { start: 1812, end: 1824, text: 'Check out the link in the description and subscribe to AcmeCloud!' },
    { start: 1860, end: 1872, text: 'Why did nobody notice that 80% of their latency came from one lock?' },
    { start: 1872, end: 1884, text: 'Actually, the secret was removing the global mutex, which cut p99 by 5x.' },
    { start: 1920, end: 1932, text: 'Thanks for joining us today, an honor to be here, see you next time!' },
  ];
  const filteredResult = findTopMoments(promoIntroOutroTranscript);
  assert.ok(filteredResult.moments.length >= 1, 'Genuine insight should survive filtering');
  assert.ok(
    filteredResult.moments[0].start >= 1850 && filteredResult.moments[0].end <= 1890,
    `Expected real insight to rank #1, got ${filteredResult.moments[0].start}-${filteredResult.moments[0].end}`
  );
  assert.ok(
    !filteredResult.moments.some((m) => m.start >= 1795 && m.end <= 1830),
    'Sponsor/promo segment must not be selected'
  );

  // 12. M1.2 Regression: Sentence-boundary title improvement on mid-clause start
  const midSentenceTitleRes = findTopMoments([
    { start: 0, end: 10, text: 'Yes, develop it in a safe way. Why are 90% of teams so good at power?' },
    { start: 10, end: 22, text: 'Actually, the truth is everyone thinks speed wins, but wisdom matters 10x more!' },
    { start: 22, end: 32, text: 'Remember this bottom line: never build autonomous systems without [laughter] checks.' },
  ], { stepSec: 40 });
  assert.ok(midSentenceTitleRes.moments.length >= 1);
  assert.ok(
    midSentenceTitleRes.moments[0].title.startsWith('Why are 90%'),
    `Expected title to advance past mid-clause fragment to sentence start, got "${midSentenceTitleRes.moments[0].title}"`
  );

  // 13. M1.2 Regression: PAmodern_transcript_view, legacy fallback, collapsed description expand, restore & missing
  async function runAsyncDomTests() {
    // 13a. Collapsed description expansion in findYouTubeTranscriptToggleButton
    let expandClicked = 0;
    let isExpanded = false;
    const toggleBtn = { disabled: false, hidden: false, click() {} };
    const expandBtn = {
      disabled: false,
      hidden: false,
      click() {
        expandClicked++;
        isExpanded = true;
      },
    };
    const expanderEl = {
      hasAttribute(name) {
        return name === 'is-expanded' ? isExpanded : false;
      },
    };
    const descRoot = {
      querySelector(sel) {
        if (sel.includes('#expand')) return expandBtn;
        if (sel.includes('#description-inline-expander')) return expanderEl;
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes('transcript')) return isExpanded ? [toggleBtn] : [];
        return [];
      },
    };
    const foundToggle = findYouTubeTranscriptToggleButton(descRoot);
    assert.equal(expandClicked, 1, 'Collapsed description should be expanded once');
    assert.equal(foundToggle, toggleBtn);
    // Calling again when already expanded must NOT click #expand again
    findYouTubeTranscriptToggleButton(descRoot);
    assert.equal(expandClicked, 1, 'Already-expanded description must not be clicked again');

    // 13b. PAmodern_transcript_view open + close/restore (with empty legacy panel also present)
    const origDocument = globalThis.document;
    try {
      let modernVisibility = '';
      let modernSegmentsLoaded = false;
      let modernCloseClicks = 0;
      let legacyCloseClicks = 0;

      const modernCloseBtn = { click() { modernCloseClicks++; modernVisibility = ''; } };
      const legacyCloseBtn = { click() { legacyCloseClicks++; } };

      const modernPanel = {
        getAttribute(attr) {
          return attr === 'visibility' ? modernVisibility : null;
        },
        querySelector(sel) {
          if (sel === '#visibility-button button') return modernCloseBtn;
          return null;
        },
        querySelectorAll(sel) {
          if (sel.includes('transcript-segment-view-model') && modernSegmentsLoaded) {
            return newYtSegments.slice(0, 2);
          }
          return [];
        },
      };

      const emptyLegacyPanel = {
        getAttribute() { return ''; },
        querySelector(sel) {
          if (sel === '#visibility-button button') return legacyCloseBtn;
          return null;
        },
        querySelectorAll() { return []; },
      };

      const openModernToggleBtn = {
        disabled: false,
        hidden: false,
        click() {
          modernVisibility = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
          modernSegmentsLoaded = true;
        },
      };

      globalThis.document = {
        documentElement: { lang: 'en' },
        querySelector(sel) {
          if (sel.includes('.ytp-live-badge')) return null;
          if (sel.includes('#visibility-button')) return modernCloseBtn;
          return null;
        },
        querySelectorAll(sel) {
          if (sel.includes('PAmodern_transcript_view')) return [emptyLegacyPanel, modernPanel];
          if (sel.includes('transcript')) return [openModernToggleBtn];
          return [];
        },
      };

      const modernRes = await extractTranscriptForCurrentMedia({
        url: 'https://www.youtube.com/watch?v=4cdowB9udPc',
        videoElement: { duration: 30 },
      });
      assert.equal(modernRes.status, 'ok');
      assert.equal(modernRes.source, 'youtube_dom');
      assert.equal(modernRes.segments.length, 2);
      assert.equal(modernCloseClicks, 1, 'PAmodern_transcript_view opened by extractor must be closed');
      assert.equal(legacyCloseClicks, 0);

      // 13c. Legacy panel already expanded by user must NOT be closed/restored
      modernCloseClicks = 0;
      const preOpenedLegacyPanel = {
        getAttribute(attr) {
          return attr === 'visibility' ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : null;
        },
        querySelector(sel) {
          if (sel === '#visibility-button button') return legacyCloseBtn;
          return null;
        },
        querySelectorAll(sel) {
          if (sel.includes('transcript-segment-view-model')) return newYtSegments.slice(0, 2);
          return [];
        },
      };
      globalThis.document = {
        documentElement: { lang: 'en' },
        querySelector() { return null; },
        querySelectorAll(sel) {
          if (sel.includes('engagement-panel-searchable-transcript')) return [preOpenedLegacyPanel];
          return [];
        },
      };
      const legacyRes = await extractTranscriptForCurrentMedia({
        url: 'https://www.youtube.com/watch?v=legacy123',
        videoElement: { duration: 30 },
      });
      assert.equal(legacyRes.status, 'ok');
      assert.equal(legacyRes.segments.length, 2);
      assert.equal(legacyCloseClicks, 0, 'Pre-opened user panel must remain open');

      // 13d. Missing transcript graceful response
      globalThis.document = {
        documentElement: { lang: 'en' },
        querySelector() { return null; },
        querySelectorAll() { return []; },
      };
      const missingRes = await extractTranscriptForCurrentMedia({
        url: 'https://www.youtube.com/watch?v=pOXKHvxpMPY',
        videoElement: { duration: 60 },
      });
      assert.equal(missingRes.status, 'no_transcript_available');
      assert.deepEqual(missingRes.segments, []);
    } finally {
      globalThis.document = origDocument;
    }
  }

  // 14. M2.1 Regression: Analysis state transitions, cancellation, navigation superseding, empty & no-transcript
  async function runM21LifecycleTests() {
    const coordinator2 = new AnalysisJobCoordinator();

    // 14a. Happy path state transitions: extracting -> scoring -> results (and <= 10, no raw transcript stored)
    const transitions = [];
    const ctrlA = new AbortController();
    const tokenA = coordinator2.startJob('moment-finder', 'vidA');
    await executeMomentFinderJob({
      url: 'https://www.youtube.com/watch?v=vidA',
      videoElement: null,
      jobToken: tokenA,
      signal: ctrlA.signal,
      onStateUpdate: (st) => transitions.push(st),
      extractTranscript: async () => ({
        status: 'ok',
        classification: { platform: 'youtube', kind: 'prerecorded_video', isSupported: true, reason: 'ok', videoId: 'vidA' },
        segments: [
          { start: 0, end: 12, text: 'Why do 90% of teams fail in year one when they skip validation?' },
          { start: 12, end: 24, text: 'Actually, the truth is focus beats volume 10x every time!' },
          { start: 24, end: 36, text: 'Remember this bottom line: [laughter] talk to users first.' },
        ],
        source: 'youtube_dom',
        language: 'en',
      }),
    });
    assert.deepEqual(transitions.map((s) => s.status), ['extracting', 'scoring', 'results']);
    const finalRes = transitions[transitions.length - 1];
    assert.ok(finalRes.moments.length >= 1 && finalRes.moments.length <= 10);
    assert.equal('segments' in finalRes, false, 'Raw transcript must not be retained in UI state');

    // 14b. Empty qualifying moments state
    const emptyStates = [];
    const ctrlB = new AbortController();
    const tokenB = coordinator2.startJob('moment-finder', 'vidB');
    await executeMomentFinderJob({
      url: 'https://www.youtube.com/watch?v=vidB',
      videoElement: null,
      jobToken: tokenB,
      signal: ctrlB.signal,
      onStateUpdate: (st) => emptyStates.push(st),
      extractTranscript: async () => ({
        status: 'ok',
        classification: { platform: 'youtube', kind: 'prerecorded_video', isSupported: true, reason: 'ok', videoId: 'vidB' },
        segments: [{ start: 0, end: 10, text: 'we walked down the hallway and sat at the desk' }],
        source: 'youtube_dom',
        language: 'en',
      }),
    });
    assert.equal(emptyStates[emptyStates.length - 1].status, 'empty');
    assert.equal(emptyStates[emptyStates.length - 1].moments.length, 0);

    // 14c. No transcript available state
    const noTxStates = [];
    const ctrlC = new AbortController();
    const tokenC = coordinator2.startJob('moment-finder', 'vidC');
    await executeMomentFinderJob({
      url: 'https://www.youtube.com/watch?v=vidC',
      videoElement: null,
      jobToken: tokenC,
      signal: ctrlC.signal,
      onStateUpdate: (st) => noTxStates.push(st),
      extractTranscript: async () => ({
        status: 'no_transcript_available',
        classification: { platform: 'youtube', kind: 'prerecorded_video', isSupported: true, reason: 'ok', videoId: 'vidC' },
        segments: [],
        source: 'none',
        language: null,
        limitation: 'Captions are disabled.',
      }),
    });
    assert.equal(noTxStates[noTxStates.length - 1].status, 'no_transcript');
    assert.equal(noTxStates[noTxStates.length - 1].message, 'Captions are disabled.');

    // 14d. Navigation / cancellation during analysis discards stale async result
    const staleStates = [];
    const ctrlOld = new AbortController();
    const tokenOld = coordinator2.startJob('moment-finder', 'vidOld');
    let resolveDelayed;
    const delayedPromise = executeMomentFinderJob({
      url: 'https://www.youtube.com/watch?v=vidOld',
      videoElement: null,
      jobToken: tokenOld,
      signal: ctrlOld.signal,
      onStateUpdate: (st) => staleStates.push(st),
      extractTranscript: () =>
        new Promise((res) => {
          resolveDelayed = res;
        }),
    });
    assert.equal(staleStates.length, 1);
    assert.equal(staleStates[0].status, 'extracting');
    // Simulate navigating to a new video before extraction resolves
    ctrlOld.abort();
    coordinator2.startJob('moment-finder', 'vidNew');
    resolveDelayed({
      status: 'ok',
      classification: { platform: 'youtube', kind: 'prerecorded_video', isSupported: true, reason: 'ok', videoId: 'vidOld' },
      segments: [{ start: 0, end: 15, text: 'Why is this stale result ignored?' }],
      source: 'youtube_dom',
      language: 'en',
    });
    await delayedPromise;
    assert.equal(staleStates.length, 1, 'Stale async result after navigation/cancel must not update UI');
  }

  // 15. M1.3 Regression: Multilingual & Unicode scoring (Hindi, Spanish, Japanese/Korean, non-reaction exclusion)
  // 15a. Unicode-aware cleanWord preservation (Devanagari matras, accented Latin, Japanese, Korean)
  const unicodeSpeech = analyzeSpeechForMotion({
    segments: [
      {
        text: 'हंसी। café! ¿Cómo estás? 日本語のテスト。 한국어!',
        start: 0,
        end: 5,
        words: [
          { word: 'हंसी।', start: 0, end: 1 },
          { word: 'café!', start: 1, end: 2 },
          { word: '¿Cómo', start: 2, end: 3 },
          { word: '日本語のテスト。', start: 3, end: 4 },
          { word: '한국어!', start: 4, end: 5 },
        ],
      },
    ],
    language: 'multi',
    modelId: 'transcript',
    backendUsed: 'wasm',
    generatedAt: 0,
  });
  assert.deepEqual(
    unicodeSpeech.words.map((w) => w.cleanWord),
    ['हंसी', 'café', 'cómo', '日本語のテスト', '한국어'],
    'Unicode letters and combining marks (Devanagari matras, accents, CJK/Hangul) must be preserved'
  );
  assert.equal(unicodeSpeech.words[0].punctuation, 'strong', 'Devanagari danda । must register as strong punctuation');
  assert.equal(unicodeSpeech.words[3].punctuation, 'strong', 'CJK 。 must register as strong punctuation');

  // 15b. Safe localized reaction markers vs non-reaction annotations ([music], throat clearing, etc.)
  const nonReactionOnly = findTopMoments([
    { start: 0, end: 10, text: '[music] [गला साफ़ करने की आवाज़] [música] [音楽]' },
    { start: 10, end: 22, text: 'we walked into the studio and adjusted the microphone stand' },
    { start: 22, end: 32, text: '[silence] [inaudible] adjusting the chair height again' },
  ]);
  assert.equal(nonReactionOnly.moments.length, 0, 'Non-reaction bracketed cues must not trigger reaction score');

  // 15c. Hindi (Devanagari) comedy Q&A + [हंसी]/[प्रशंसा] qualifies without lowering minScore
  const hindiComedy = findTopMoments([
    { start: 0, end: 10, text: 'आप मेलबर्न में क्या काम करते हैं? [हंसी]' },
    { start: 10, end: 22, text: 'मैं असिस्टेंट फार्मासिस्ट हूं। दो मेटाल, तीन पेन 40 एक्सपायरी देख लियो! [प्रशंसा]' },
    { start: 22, end: 34, text: 'इंडिया में ओवर द काउंटर सब कुछ मिलता है। [हौसला बढ़ाने की आवाज़]' },
  ]);
  assert.ok(hindiComedy.moments.length >= 1, 'Hindi comedy with Q&A + localized reactions should qualify');
  assert.ok(hindiComedy.moments[0].signalTags.includes('Laughter / reaction'));
  assert.ok(hindiComedy.moments[0].score >= 0.48);

  // 15d. Spanish Q&A + [risas]/[aplausos] + accented vocabulary & title danda/inverted question handling
  const spanishPodcast = findTopMoments([
    { start: 0, end: 10, text: '¿Por qué el 80% de las empresas fracasan el primer año?' },
    { start: 10, end: 22, text: '¡Exactamente! La información sin validación nunca funciona, jajaja! [risas]' },
    { start: 22, end: 34, text: 'Esa es la lección más importante para cualquier equipo nuevo. [aplausos]' },
  ]);
  assert.ok(spanishPodcast.moments.length >= 1, 'Spanish Q&A + [risas] should qualify');
  assert.ok(spanishPodcast.moments[0].signalTags.includes('Laughter / reaction'));

  // 15e. Japanese / Korean Q&A + reaction cues
  const japaneseShow = findTopMoments([
    { start: 0, end: 10, text: 'どうして90%の人がこの間違いをするのでしょうか？' },
    { start: 10, end: 22, text: '実は準備不足が原因なんです！本当に驚きました！ [笑]' },
    { start: 22, end: 34, text: '会場からも大きな拍手が起きました。 [拍手]' },
  ]);
  assert.ok(japaneseShow.moments.length >= 1, 'Japanese Q&A + [笑]/[拍手] should qualify');

  // 15f. Bland non-English transcript must still return 0 moments (no artificial score inflation)
  const blandHindi = findTopMoments([
    { start: 0, end: 10, text: 'हम कमरे में गए और कुर्सी पर बैठ गए।' },
    { start: 10, end: 20, text: 'उसके बाद हमने मेज पर रखी किताबें देखीं।' },
    { start: 20, end: 30, text: 'फिर हम बाहर गए और वापस आ गए।' },
  ]);
  assert.equal(blandHindi.moments.length, 0, 'Bland non-English transcript must return 0 moments');

  // 16. M2.2 Regression: Boundary clamping, reset, preview lifecycle, pause/resume, switch, nav & unmount cleanup
  async function runM22Tests() {
    // 16a. Boundary clamping & minimum duration & unknown duration
    assert.deepEqual(clampMomentBounds(-5, 25, 120), { start: 0, end: 25 });
    assert.deepEqual(clampMomentBounds(10, 140, 120), { start: 10, end: 120 });
    assert.deepEqual(clampMomentBounds(50, 48, 120), { start: 50, end: 51 });
    assert.deepEqual(clampMomentBounds(119.8, 120, 120), { start: 119, end: 120 });
    assert.deepEqual(clampMomentBounds(-3, 500, undefined), { start: 0, end: 500 });
    assert.deepEqual(clampMomentBounds(10, 10, null), { start: 10, end: 11 });

    // 16b. Reset to original & M2.3 payload helper
    const sampleMoments = [
      { start: 20, end: 50, title: 'Moment One', reason: 'Q&A', score: 0.7, signalTags: [] },
    ];
    const editedMap = { 0: { start: 25, end: 45 } };
    assert.deepEqual(getSelectedMomentPayload(sampleMoments, 0, editedMap), {
      start: 25,
      end: 45,
      title: 'Moment One',
    });
    delete editedMap[0];
    assert.deepEqual(getSelectedMomentPayload(sampleMoments, 0, editedMap), {
      start: 20,
      end: 50,
      title: 'Moment One',
    });

    // Helper mock HTMLVideoElement
    function makeMockVideo(initialDuration = 120) {
      const listeners = new Map();
      return {
        currentTime: 0,
        duration: initialDuration,
        paused: true,
        playCalls: 0,
        pauseCalls: 0,
        listenerCount(type) {
          return listeners.get(type)?.size ?? 0;
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
          listeners.get(type)?.delete(fn);
        },
        emit(type) {
          for (const fn of [...(listeners.get(type) ?? [])]) fn();
        },
        pause() {
          this.paused = true;
          this.pauseCalls++;
          this.emit('pause');
        },
      };
    }

    const mockVid = makeMockVideo(120);
    const statuses = [];
    let adPlaying = false;
    let blockedMsg = null;

    const controller = new MomentPreviewController({
      getVideo: () => mockVid,
      playVideo: async (v) => {
        v.paused = false;
        v.playCalls++;
        return { success: true };
      },
      isAdPlaying: () => adPlaying,
      onStatusChange: (st) => statuses.push(st),
      onBlocked: (msg) => {
        blockedMsg = msg;
      },
    });

    // 16c. Ad playback guard
    adPlaying = true;
    const adBlocked = await controller.start({ start: 10, end: 30 });
    assert.equal(adBlocked, false);
    assert.ok(blockedMsg && blockedMsg.includes('advertisement'));
    adPlaying = false;

    // 16d. Start preview & auto-stop at end
    const started = await controller.start({ start: 15, end: 30 });
    assert.equal(started, true);
    assert.equal(mockVid.currentTime, 15);
    assert.equal(controller.getStatus(), 'playing');
    assert.equal(mockVid.listenerCount('timeupdate'), 1);

    mockVid.currentTime = 30;
    mockVid.emit('timeupdate');
    assert.equal(controller.getStatus(), 'idle', 'Preview must auto-stop at end');
    assert.equal(mockVid.paused, true);
    assert.equal(mockVid.listenerCount('timeupdate'), 0, 'All listeners must be cleaned up on auto-stop');

    // 16e. Manual pause & resume
    await controller.start({ start: 40, end: 60 });
    mockVid.currentTime = 48;
    controller.pause();
    assert.equal(controller.getStatus(), 'paused');
    assert.equal(mockVid.paused, true);
    await controller.resume();
    assert.equal(controller.getStatus(), 'playing');
    assert.equal(mockVid.currentTime, 48, 'Resume within bounds keeps current position');

    // 16f. Boundary changes during playback
    controller.updateBounds({ start: 52, end: 65 });
    assert.equal(mockVid.currentTime, 52, 'Advancing start past currentTime seeks forward');
    controller.updateBounds({ start: 45, end: 51 });
    assert.equal(controller.getStatus(), 'idle', 'Shrinking end below currentTime stops preview');

    // 16g. Switching moments & cleanup on navigation/unmount/emptied
    await controller.start({ start: 10, end: 25 });
    await controller.start({ start: 70, end: 90 });
    assert.equal(mockVid.currentTime, 70);
    assert.equal(mockVid.listenerCount('timeupdate'), 1, 'Switching moments must not leak listeners');

    mockVid.emit('emptied');
    assert.equal(controller.getStatus(), 'idle');
    assert.equal(mockVid.listenerCount('timeupdate'), 0);

    await controller.start({ start: 5, end: 20 });
    controller.stop({ pauseVideo: false });
    assert.equal(controller.getStatus(), 'idle');
    assert.equal(mockVid.listenerCount('timeupdate'), 0, 'Navigation/unmount stop must remove all listeners');
  }

  // 17. Unified Transcript-Independent & Live DVR Tests
  async function runUnifiedTests() {
    // 17a. Base64 Float32 PCM encode/decode round-trip (zero Array.from)
    const samplePcm = new Float32Array([0.25, -0.5, 0.75, -0.125]);
    const b64 = encodeFloat32Base64(samplePcm);
    const decoded = decodeFloat32Base64(b64);
    assert.equal(decoded.length, samplePcm.length);
    for (let i = 0; i < samplePcm.length; i++) {
      assert.ok(Math.abs(decoded[i] - samplePcm[i]) < 1e-6);
    }

    // 17b. Live streams (including DVR) are paused and excluded from Moment Finder
    const ytLivePaused = classifyMediaForMomentFinder('https://www.youtube.com/watch?v=liveDvr1', {
      hasActiveLiveBadge: true,
      duration: 3600,
    });
    assert.equal(ytLivePaused.kind, 'active_livestream');
    assert.equal(ytLivePaused.isSupported, false);

    const twitchLivePaused = classifyMediaForMomentFinder('https://www.twitch.tv/shroud');
    assert.equal(twitchLivePaused.kind, 'active_livestream');
    assert.equal(twitchLivePaused.isSupported, false);

    const kickLivePaused = classifyMediaForMomentFinder('https://kick.com/xqc');
    assert.equal(kickLivePaused.kind, 'active_livestream');
    assert.equal(kickLivePaused.isSupported, false);

    // 17c. Background audio transcription preserves source timestamps & NEVER alters visible playback
    const untouchedPlayer = {
      currentSrc: 'https://example.com/progressive-video.mp4',
      currentTime: 42,
      paused: true,
      playbackRate: 1,
      muted: false,
      volume: 0.8,
      playCalled: false,
      pauseCalled: false,
      pause() { this.pauseCalled = true; },
      play() { this.playCalled = true; return Promise.resolve(); },
    };
    const fallbackRes = await transcribeMediaFallback({
      videoElement: untouchedPlayer,
      startSec: 3550,
      endSec: 3590,
      chunkDurationSec: 20,
      acquireBackgroundAudio: async () => new Float32Array(40 * 16000),
      transcribeChunk: async ({ chunkStartSec }) => ({
        ok: true,
        chunks: [
          {
            text:
              chunkStartSec === 3550
                ? 'Why do 90% of startups fail in year one?'
                : 'The truth is focus beats volume 10x! [laughter]',
            timestamp: [1.5, 8.0],
          },
        ],
      }),
    });
    assert.equal(fallbackRes.status, 'ok');
    assert.equal(fallbackRes.segments[0].start, 3551.5, 'Source timestamp offset must be preserved');
    assert.equal(fallbackRes.segments[1].start, 3571.5);
    assert.equal(untouchedPlayer.playCalled, false, 'Must never call play() on visible video');
    assert.equal(untouchedPlayer.pauseCalled, false, 'Must never call pause() on visible video');
    assert.equal(untouchedPlayer.currentTime, 42, 'Visible currentTime must remain untouched');
    assert.equal(untouchedPlayer.playbackRate, 1, 'Visible playbackRate must remain untouched');
    assert.equal(untouchedPlayer.muted, false, 'Visible muted must remain untouched');
    assert.equal(untouchedPlayer.volume, 0.8, 'Visible volume must remain untouched');

    // 17c-2. MSE blob: stream with no transcript returns audio_unavailable WITHOUT playing visible video
    const msePlayer = {
      currentSrc: 'blob:https://www.youtube.com/12345-67890',
      currentTime: 10,
      paused: true,
      playbackRate: 1,
      muted: false,
      volume: 1,
      playCalled: false,
      play() { this.playCalled = true; return Promise.resolve(); },
    };
    const mseRes = await transcribeMediaFallback({
      videoElement: msePlayer,
      startSec: 0,
      endSec: 600,
    });
    assert.equal(mseRes.status, 'audio_unavailable');
    assert.ok(mseRes.reason && mseRes.reason.includes('MSE stream'));
    assert.equal(msePlayer.playCalled, false, 'MSE fallback must never auto-play visible video');
    assert.equal(msePlayer.currentTime, 10);
    assert.equal(msePlayer.paused, true);

    // 17d. Unified executeMomentFinderJob: VOD without transcript -> local Whisper fallback -> scored moments
    const vodStates = [];
    const coord3 = new AnalysisJobCoordinator();
    const tokVod = coord3.startJob('moment-finder', 'twitch-vod:123');
    const ctrlVod = new AbortController();
    await executeMomentFinderJob({
      url: 'https://www.twitch.tv/videos/123',
      videoElement: { duration: 60 },
      jobToken: tokVod,
      signal: ctrlVod.signal,
      onStateUpdate: (st) => vodStates.push(st),
      extractTranscript: async () => ({
        status: 'no_transcript_available',
        classification: {
          platform: 'twitch',
          kind: 'completed_vod',
          isSupported: true,
          reason: 'Completed Twitch VOD detected.',
          videoId: 'twitch-vod:123',
        },
        segments: [],
        source: 'none',
        language: null,
      }),
      transcribeFallback: async () => ({
        status: 'ok',
        analyzedStartSec: 0,
        analyzedEndSec: 60,
        chunksProcessed: 3,
        segments: [
          { start: 0, end: 12, text: 'Why did 85% of players miss this secret strategy?' },
          { start: 12, end: 24, text: 'Actually, the bottom line is timing beats speed 5x! [laughter]' },
        ],
      }),
    });
    assert.deepEqual(vodStates.map((s) => s.status), ['extracting', 'transcribing', 'scoring', 'results']);
    const vodFinal = vodStates[vodStates.length - 1];
    assert.equal(vodFinal.transcriptSource, 'whisper_local');
    assert.ok(vodFinal.moments.length >= 1 && vodFinal.moments.length <= 10);

    // 17e. DRM / unavailable audio returns audio_unavailable cleanly
    const drmStates = [];
    const tokDrm = coord3.startJob('moment-finder', 'kick-vod:999');
    await executeMomentFinderJob({
      url: 'https://kick.com/xqc/videos/999',
      videoElement: { duration: 60, mediaKeys: {} },
      jobToken: tokDrm,
      signal: new AbortController().signal,
      onStateUpdate: (st) => drmStates.push(st),
      extractTranscript: async () => ({
        status: 'no_transcript_available',
        classification: {
          platform: 'kick',
          kind: 'completed_vod',
          isSupported: true,
          reason: 'Completed Kick VOD',
          videoId: 'kick-vod:999',
        },
        segments: [],
        source: 'none',
        language: null,
      }),
    });
    assert.equal(drmStates[drmStates.length - 1].status, 'audio_unavailable');

    // 17f. Full-video 2-hour (7200s) incremental prerecorded fallback (no 180s cap)
    let twoHourChunks = 0;
    const twoHourRes = await transcribeMediaFallback({
      videoElement: {
        currentTime: 0,
        paused: true,
        playbackRate: 1,
        muted: false,
        volume: 1,
        pause() {},
        play() { return Promise.resolve(); },
      },
      startSec: 0,
      endSec: 7200,
      chunkDurationSec: 30,
      acquireBackgroundAudio: async () => new Float32Array(7200 * 16000),
      transcribeChunk: async ({ chunkStartSec }) => {
        twoHourChunks++;
        return {
          ok: true,
          chunks:
            chunkStartSec === 3600
              ? [{ text: 'Why do 90% of creators miss this 2-hour insight?', timestamp: [2, 10] }]
              : [],
        };
      },
    });
    assert.equal(twoHourChunks, 240, '2-hour video must process all 240x30s chunks without 180s cap');
    assert.equal(twoHourRes.status, 'ok');
    assert.equal(twoHourRes.segments[0].start, 3602);

    // 17g. Quality-tiered results (Strong, Possible, Best Available) & Hindi/Storytelling/Tutorial
    const possibleOnly = findTopMoments([
      { start: 0, end: 12, text: 'Wait, remember when we tried building this step 1 framework?' },
      { start: 12, end: 24, text: 'Turns out 3 out of 4 teams had the exact same bottleneck.' },
      { start: 24, end: 36, text: 'Here is how we fixed it on the next sprint.' },
    ]);
    assert.ok(possibleOnly.moments.length >= 1 && possibleOnly.moments.length <= 5);
    assert.ok(
      ['strong', 'possible', 'best_available'].includes(possibleOnly.moments[0].qualityTier),
      'Returned moment must carry an honest qualityTier badge'
    );
  }

  return runAsyncDomTests()
    .then(() => runM21LifecycleTests())
    .then(() => runM22Tests())
    .then(() => runUnifiedTests())
    .then(() => {
      console.log(`All Moment Finder M1..M2.2 + Unified tests passed! (90m transcript scored in ${elapsedMs}ms, ${longResult.moments.length} moments selected across ${quartiles.size} quartiles)`);
    });
}

await runTests();
