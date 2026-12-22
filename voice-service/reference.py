"""Makes a clean mono WAV from the reference clip. The original file is only read, never changed."""
import sys
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

SAMPLE_RATE = 24_000
# Chatterbox listens to the first 10 s for the sound of the voice and the first 6 s for its rhythm.
WANTED_SECONDS = 10.0


def prepare(source: Path, target: Path) -> dict:
    audio, _ = librosa.load(source, sr=SAMPLE_RATE, mono=True)
    audio, _ = librosa.effects.trim(audio, top_db=35)
    spans = librosa.effects.split(audio, top_db=35, frame_length=1024, hop_length=256)
    want = int(WANTED_SECONDS * SAMPLE_RATE)

    best_start, best_score = 0, -1.0
    if len(audio) > want:
        # Start only where speech starts, and pick the window with the most speech in it.
        for start, _ in spans:
            if start + want > len(audio):
                break
            voiced = sum(max(0, min(e, start + want) - max(s, start)) for s, e in spans)
            # Prefer a window that ends in a pause instead of in the middle of a word.
            end = start + want
            ends_quiet = not any(s < end < e for s, e in spans)
            score = voiced / want + (0.08 if ends_quiet else 0)
            if score > best_score:
                best_start, best_score = int(start), score
    clip = audio[best_start : best_start + want]

    peak = float(np.max(np.abs(clip))) or 1.0
    clip = clip * (0.89 / peak)
    fade = int(0.01 * SAMPLE_RATE)
    clip[:fade] *= np.linspace(0, 1, fade)
    clip[-fade:] *= np.linspace(1, 0, fade)
    target.parent.mkdir(parents=True, exist_ok=True)
    sf.write(target, clip, SAMPLE_RATE, subtype="PCM_16")
    return {
        "source_seconds": round(len(audio) / SAMPLE_RATE, 2),
        "from": round(best_start / SAMPLE_RATE, 2),
        "seconds": round(len(clip) / SAMPLE_RATE, 2),
        "clipping_percent": round(float(np.mean(np.abs(audio) > 0.995)) * 100, 4),
    }


if __name__ == "__main__":
    print(prepare(Path(sys.argv[1]), Path(sys.argv[2])))
