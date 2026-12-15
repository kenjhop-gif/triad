import { useEffect, useMemo, useState } from 'react';
import { ChordDiagram } from './ChordDiagram';
import { voicingsFor, voicingNotes } from '../lib/voicings';
import { parseChord, tuningLabel } from '../lib/music';
import { Icon } from './Icon';

interface Props {
  chord: string;
  tuning: string;
  initial?: number;
  lefty?: boolean;
  onClose: () => void;
  onPick?: (index: number) => void;
}

export function ChordPopup({ chord, tuning, initial = 0, lefty, onClose, onPick }: Props) {
  const voicings = useMemo(() => voicingsFor(chord, tuning, 10), [chord, tuning]);
  const [i, setI] = useState(Math.min(initial, Math.max(0, voicings.length - 1)));
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setI((x) => Math.min(voicings.length - 1, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose, voicings.length]);
  const v = voicings[i] ?? null;
  const p = parseChord(chord);
  const flats = chord.includes('b');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <h3>{chord}</h3>
          <div className="spacer" />
          <button className="btn icon ghost" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        {p?.bass && <div className="muted small">Slash chord: play {chord.split('/')[0]} with {p.bass} in the bass</div>}
        <div style={{ display: 'flex', justifyContent: 'center', margin: '10px 0' }}>
          <ChordDiagram voicing={v} width={200} lefty={lefty} notes={v ? voicingNotes(v, tuning, flats) : undefined} />
        </div>
        {voicings.length > 1 ? (
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn icon" disabled={i === 0} onClick={() => setI(i - 1)} aria-label="Previous voicing">
              <Icon name="left" />
            </button>
            <span className="muted">
              Voicing {i + 1} of {voicings.length}
            </span>
            <button className="btn icon" disabled={i >= voicings.length - 1} onClick={() => setI(i + 1)} aria-label="Next voicing">
              <Icon name="right" />
            </button>
          </div>
        ) : null}
        {!voicings.length && <p className="muted">No shape found for this chord name. Fix it in the song editor.</p>}
        <div className="row" style={{ marginTop: 12 }}>
          <span className="muted small">Tuning: {tuningLabel(tuning)}</span>
          <div className="spacer" />
          {onPick && voicings.length > 1 && (
            <button
              className="btn primary"
              onClick={() => {
                onPick(i);
                onClose();
              }}
            >
              Use this shape
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
