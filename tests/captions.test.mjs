import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCaptionReader, segmentOffsets, sentenceTimeline } from '../lib/captionSentences.js';
import { transcriptTimeline } from '../lib/youtubeTranscript.js';
import { cueAt } from '../lib/subtitleQueue.js';
import { windows, sentences } from './rolling.mjs';

const cue = (source, i) => ({ source, videoTimeSeconds: i * 2, endTimeSeconds: i * 2 + 2 });
const sources = rows => rows.map(row => row.source);
const split = lines => sources(sentenceTimeline(lines.map(cue), 'video'));

test('rolling two-line windows become two sentences and the next sentence owns its start', () => {
  const rows = sentenceTimeline(windows.map(cue), 'video');
  assert.deepEqual(sources(rows), sentences);
  assert.equal(rows[0].videoTimeSeconds, 0);
  assert.equal(rows[1].videoTimeSeconds, 8.25);
  assert.equal(rows[0].endTimeSeconds, rows[1].videoTimeSeconds);
  assert.equal(rows[1].endTimeSeconds, 14);
});

test('live CC holds drafts until the sentence boundary and never publishes a rolling prefix', () => {
  const reader = createCaptionReader({ live: true });
  const batches = windows.map((source, i) => sources(reader.push({ source, videoTimeSeconds: 2 * i })));
  assert.deepEqual(batches, [[], [], [], [], [sentences[0]], [], [sentences[1]]]);
  assert.deepEqual(reader.flush(), []);
  assert.equal(reader.hasDraft, false);
});

test('ASR correction, delayed punctuation, overlap longer than ten words and seek reset', () => {
  const reader = createCaptionReader({ live: true });
  assert.deepEqual(reader.push(cue('We see the cat', 0)), []);
  assert.deepEqual(reader.push(cue('We see the dog', 1)), []);
  assert.deepEqual(sources(reader.push(cue('We see the dog. Here is', 2))), ['We see the dog.']);
  reader.reset();
  assert.deepEqual(sources(reader.push(cue('A different video.', 3))), ['A different video.']);
  const long = 'a small example of the full screen mode on a mobile device';
  assert.deepEqual(split(['This is ' + long, long + ' in action.']), ['This is ' + long + ' in action.']);
});

test('respects punctuation, titles, decimals, genuine repetition, hyphens and silence', () => {
  assert.deepEqual(split(['Dr. Smith used 3.5 stars. Did he?', 'Yes.', 'Yes.', 'Try copy- paste!']),
    ['Dr. Smith used 3.5 stars.', 'Did he?', 'Yes.', 'Yes.', 'Try copy-paste!']);
  assert.deepEqual(sources(sentenceTimeline([cue('first idea', 0), cue('second idea', 3)], 'vid')),
    ['first idea', 'second idea']);
});

test('JSON3 word offsets place the second sentence at the spoken word, including split tokens', () => {
  const offsets = segmentOffsets({ segs: [{ utf8: 'One' }, { utf8: '.' }, { utf8: ' Next', tOffsetMs: 1400 }, { utf8: ' sentence.', tOffsetMs: 1750 }] });
  assert.deepEqual(offsets, [0, 1.4, 1.75]);
  const rows = sentenceTimeline([{ ...cue('One. Next sentence.', 0), offsets }], 'video');
  assert.deepEqual(sources(rows), ['One.', 'Next sentence.']);
  assert.equal(rows[0].endTimeSeconds, 1.4);
  assert.equal(rows[1].videoTimeSeconds, 1.4);
});

test('unpunctuated speech stays bounded, with no missing or repeated words', () => {
  const words = Array.from({ length: 110 }, (_, i) => 'w' + i);
  const lines = Array.from({ length: 10 }, (_, i) => words.slice(i * 10, i * 10 + 20).join(' '));
  const result = split(lines);
  assert(result.length > 2);
  assert(result.every(text => text.split(' ').length <= 44));
  assert.equal(result.join(' '), words.join(' '));
});

test('late punctuation splits the middle of an unfinished window', () => {
  assert.deepEqual(split(['Here we go Next', 'we go. Next comes the example!']),
    ['Here we go.', 'Next comes the example!']);
});

test('unpunctuated transcript restores thoughts across rows, with a distinct seek time per sentence', () => {
  const rows = [
    { time: '0:00', text: 'to include all of these aspects all five of these this will maximize the reusability of the information in your knowledge graph in earlier videos i’ve already talked about' },
    { time: '0:14', text: 'the application of time in your knowledge graph i introduced the obsidian map view plugin as well as i showed you this idea about the fantasy maps of content' },
    { time: '0:27', text: 'when it comes to time there are many ways to represent time in a knowledge graph it could be as simple as integrating your calendar into the knowledge graph' },
    { time: '0:40', text: 'but it could also involve the use of various timelines' }
  ];
  const items = transcriptTimeline(rows, 45, 'sample');
  assert.deepEqual(sources(items), [
    'to include all of these aspects all five of these',
    'this will maximize the reusability of the information in your knowledge graph',
    'in earlier videos i’ve already talked about the application of time in your knowledge graph',
    'i introduced the obsidian map view plugin',
    'as well as i showed you this idea about the fantasy maps of content',
    'when it comes to time there are many ways to represent time in a knowledge graph',
    'it could be as simple as integrating your calendar into the knowledge graph',
    'but it could also involve the use of various timelines'
  ]);
  assert.equal(sources(items).join(' '), rows.map(row => row.text).join(' '));
  assert.equal(cueAt(items, 14), 2);
  for (const [i, item] of items.entries()) {
    assert(item.endTimeSeconds > item.videoTimeSeconds);
    assert.equal(cueAt(items, item.videoTimeSeconds), i);
    const pausedSeek = Math.trunc(item.videoTimeSeconds * 1e6) / 1e6;
    assert.equal(cueAt(items, pausedSeek), i);
    if (i) assert.equal(cueAt(items, item.videoTimeSeconds - 0.001), i - 1);
  }
});

test('word timing and topic changes split speech without splitting an embedded clause', () => {
  const source = 'here is my first drawing pencils are useful tools';
  const items = sentenceTimeline([{ source, videoTimeSeconds: 7, endTimeSeconds: 12,
    offsets: [0, 0.2, 0.4, 0.6, 1, 2.5, 3, 3.2, 3.7] }], 'timed');
  assert.deepEqual(sources(items), ['here is my first drawing', 'pencils are useful tools']);
  assert.equal(items[1].videoTimeSeconds, 9.5);
  assert.deepEqual(split(['today i want to show you how i use a camera',
    'for example we can take a photo of the street']), [
    'today i want to show you how i use a camera', 'for example we can take a photo of the street'
  ]);
  assert.deepEqual(split(['the first thing i want to show you is how i use the app to organize all of my tasks']),
    ['the first thing i want to show you is how i use the app to organize all of my tasks']);
});

test('a final live ASR window can contain several thoughts without punctuation', () => {
  const reader = createCaptionReader({ live: true });
  reader.push({ source: 'this is a test this is another one here is the last one', videoTimeSeconds: 2 });
  assert.deepEqual(sources(reader.flush()), ['this is a test', 'this is another one', 'here is the last one']);
});

test('a brief retained VTT line and one-word overlap do not repeat the ending', () => {
  const rows = sentenceTimeline([cue('Now it makes sense.', 0),
    { source: 'makes sense.', videoTimeSeconds: 2, endTimeSeconds: 2.01 },
    { source: 'sense. What comes next?', videoTimeSeconds: 2.01, endTimeSeconds: 4 }], 'video');
  assert.deepEqual(sources(rows), ['Now it makes sense.', 'What comes next?']);
});

test('retained live rows do not repeat, short repeated utterances and seek reset still work', () => {
  const reader = createCaptionReader({ live: true });
  const push = (source, videoTimeSeconds) => sources(reader.push({ source, videoTimeSeconds }));
  assert.deepEqual(push('Here are the steps in the example.', 0), ['Here are the steps in the example.']);
  assert.deepEqual(push('steps in the example.', 1), []);
  assert.deepEqual(push('steps in the example. Next up.', 2), ['Next up.']);
  assert.deepEqual(push('Yes.', 3), ['Yes.']);
  assert.deepEqual(push('Yes.', 4), ['Yes.']);
  reader.reset();
  assert.deepEqual(push('steps in the example.', 2), ['steps in the example.']);
});

test('continuous live speech can translate a clause at eight seconds without losing the rest', () => {
  const reader = createCaptionReader({ live: true });
  const lines = ['We can look at the first example,', 'and then explore other ways', 'to solve it'];
  const batches = lines.map((source, i) => sources(reader.push({ source, videoTimeSeconds: i * 4 })));
  assert.deepEqual(batches, [[], [], [lines[0]]]);
  assert.equal([...batches.flat(), ...sources(reader.flush())].join(' '), lines.join(' '));
});

test('YouTube transcript supports hour marks, same-second segments, silent gaps and exact seeks', () => {
  const rows = [
    { time: '0:01', text: 'Here is the' }, { time: '0:01', text: 'first example.' },
    { time: '13:05', text: 'Try another example.' }, { time: '13:13', text: 'This is next.' },
    { time: '1:00:07', text: 'All done.' }
  ];
  const items = transcriptTimeline(rows, 3610, 'video');
  assert.deepEqual(sources(items), ['Here is the first example.', 'Try another example.', 'This is next.', 'All done.']);
  assert.equal(cueAt(items, 0.9), -1);
  assert.equal(cueAt(items, 792.9), 1);
  assert.equal(cueAt(items, 793), 2);
  assert.equal(cueAt(items, 999), -1);
  assert.equal(cueAt(items, 3609), 3);
  assert.equal(cueAt(items, 3610), -1);
});

test('a partial, malformed, out of order or live transcript cannot replace live CC', () => {
  const base = [{time: '0:00', text: 'First.'}, {time: '0:06', text: 'Last.'}];
  for (const duration of [NaN, Infinity, 5, 2637]) assert.deepEqual(transcriptTimeline(base, duration, 'v'), []);
  for (const time of ['1 second', '0:61', '0:00:03', '00:99:00']) {
    assert.deepEqual(transcriptTimeline([...base, {time, text: 'Bad.'}], 10, 'v'), []);
  }
  assert.deepEqual(transcriptTimeline(base.toReversed(), 10, 'v'), []);
});
