import { describe, it, expect } from 'vitest';
import { convertToChordPro, isChordLine, mergeChordLyric } from './convert';
import { parseChordPro } from './chordpro';

describe('chord lines', () => {
  it('detects', () => {
    expect(isChordLine('G        D/F#     Em   C')).toBe(true);
    expect(isChordLine('Am  |  F  |  C  G  | x2')).toBe(true);
    expect(isChordLine('A man walks down the street')).toBe(false);
    expect(isChordLine('Am I wrong')).toBe(false);
  });
  it('merges by column', () => {
    expect(mergeChordLyric('G       C', 'Hello my friend')).toBe('[G]Hello my[C] friend');
    expect(mergeChordLyric('G    C        D', 'Hi')).toBe('[G]Hi   [C]         [D]');
  });
});

describe('convert', () => {
  const sample = `Wandering Road Chords by The Example Band
Capo 2nd fret

[Intro]
G  C  G  D

[Verse 1]
G              C
Walking down a wandering road
Em          D
Looking for my home

[Chorus]
C       G
Oh the road
e|---0---3---|
B|---1---0---|
`;
  it('converts tab-site text', () => {
    const r = convertToChordPro(sample);
    expect(r.meta.title).toBe('Wandering Road');
    expect(r.meta.artist).toBe('The Example Band');
    expect(r.meta.capo).toBe(2);
    expect(r.chordpro).toContain('{start_of_verse: Verse 1}');
    expect(r.chordpro).toContain('[G]Walking down a [C]wandering road');
    expect(r.chordpro).toContain('{start_of_chorus: Chorus}');
    expect(r.chordpro).toContain('{start_of_tab}');
    expect(r.meta.key).toBe('G');
    const p = parseChordPro(r.chordpro);
    expect(p.sections.map((s) => s.kind)).toEqual(['verse', 'verse', 'chorus', 'tab']);
  });
  it('keeps ChordPro input', () => {
    const r = convertToChordPro('{title: Song}\n{artist: Me}\n{key: D}\n[D]Hello [A]there\n');
    expect(r.meta.title).toBe('Song');
    expect(r.chordpro.trim()).toBe('[D]Hello [A]there');
  });
  it('strips [ch] markup', () => {
    const r = convertToChordPro('[ch]Am[/ch]     [ch]F[/ch]\nSome words here\n');
    expect(r.chordpro).toContain('[Am]Some wo[F]rds here');
  });
  it('flags unknown chords', () => {
    const r = convertToChordPro('{t: x}\n[Gx7q]la [C]la');
    expect(r.unknownChords).toEqual(['Gx7q']);
  });
});

import { chordProToPlainText } from './chordpro';
describe('round trip', () => {
  it('plain → chordpro → plain', () => {
    const plain = 'G              C\nWalking down a wandering road';
    const cp = convertToChordPro('{t: x}\n' + convertToChordPro(plain).chordpro).chordpro;
    expect(chordProToPlainText(cp).trimEnd()).toBe(plain);
  });
});
describe('ocr fixes', () => {
  it('fixes ( for C on chord lines', () => {
    expect(isChordLine('(        G/B')).toBe(true);
    expect(mergeChordLyric('(    G/B', 'Hold the light')).toBe('[C]Hold [G/B]the light');
    expect(mergeChordLyric('6    Am', 'Hold the light')).toBe('[G]Hold [Am]the light');
  });
});
