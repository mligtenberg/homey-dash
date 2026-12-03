import numpy as np

import wake


def _pcm(seconds: float, level: float) -> bytes:
    n = int(seconds * wake.RATE)
    t = np.arange(n) / wake.RATE
    return (np.sin(2 * np.pi * 220 * t) * level * 32767).astype(np.int16).tobytes()


def test_short_utterance_ends_on_silence_without_hold():
    seg = wake.Segmenter()
    seg.feed(_pcm(1.0, 0.0))
    out = seg.feed(_pcm(0.5, 0.3) + _pcm(1.0, 0.0))
    assert len(out) == 1


def test_hold_keeps_recording_for_that_much_audio():
    seg = wake.Segmenter()
    seg.feed(_pcm(1.0, 0.0))
    seg.hold()  # wake word: at least 3 s
    assert seg.feed(_pcm(0.5, 0.3) + _pcm(2.0, 0.0)) == []  # the pause would have ended it
    out = seg.feed(_pcm(0.5, 0.3) + _pcm(0.2, 0.0))  # more words within the 3 s, then silence past it
    assert out == [] and seg.speaking
    out = seg.feed(_pcm(1.0, 0.0))
    assert len(out) == 1 and not seg.speaking
    assert len(out[0]) >= 3.0 * wake.RATE  # the words after the pause are part of it
