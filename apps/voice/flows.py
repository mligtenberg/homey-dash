"""Voice triggers: sentences set in Management that start a Homey flow ("ik ben thuis" -> Coming home).

Needle 3 decides which sentence was meant, so "ik ben thuisgekomen" or "ik ben weer thuis" still start the flow for
"ik ben thuis". It gets one tool, run_flow, whose only argument is one of the sentences (an enum); the sentences are
its triggers too. Measured on 26 Dutch sentences, against tools of their own per flow: one tool with an enum picks
right far more often, and its calls below Needle's confidence cut-off (suppressed_calls) are nearly always wrong, so
only its confident calls count.

What it picks must still be supported by the words, as with the device commands: the two sentences share a word (or
one word starts the other, thuis/thuisgekomen), and what was said does not deny it ("ik ben niet thuis", which Needle
takes for "ik ben thuis").

A trigger is {"id", "name", "phrases"} as HomeyDash lists them (/api/voice/triggers); the result names the trigger,
and HomeyDash looks up its flow, so the service can only start a flow someone set up a trigger for.
"""
from __future__ import annotations

import logging
import os
import threading
import time

from matcher import Result, norm

log = logging.getLogger("voice.flows")

NEGATIONS = {"niet", "geen", "nooit", "niets", "niks"}
# Words that say nothing of which flow was meant: a shared "ik" or "zet" is no reason to start one.
FILLER = {"ik", "je", "jij", "u", "we", "wij", "ze", "het", "de", "een", "dit", "dat", "die", "is", "ben", "bent", "zijn",
          "ga", "gaat", "gaan", "zet", "doe", "maak", "wil", "mag", "kun", "kan", "even", "nu", "maar", "en", "of", "er",
          "hier", "daar", "mijn", "me", "mij", "naar", "van", "voor", "op", "in", "aan", "uit", "met", "te", "weer",
          "hey", "hoi", "hallo", "alsjeblieft", "graag", "dan", "nou", "ook", "al"}

# Needle runs one tool set at a time (the engine is shared), so a flow match and a device command never overlap.
lock = threading.Lock()


def words(text: str) -> set[str]:
    return {w for w in norm(text).split() if w not in FILLER and len(w) >= 3}


def grounded(text: str, phrase: str) -> bool:
    """Whether what was said supports the sentence Needle picked: a word in common, or one that starts another
    ("thuisgekomen" and "thuis"), and no denial the sentence itself doesn't have."""
    said, meant = norm(text).split(), norm(phrase).split()
    if (set(said) & NEGATIONS) - set(meant):
        return False
    return any(a == b or (min(len(a), len(b)) >= 4 and (a.startswith(b) or b.startswith(a)))
               for a in words(text) for b in words(phrase))


class Needle:
    """Needle 3 with the run_flow tool for the current sentences; made again when they change."""

    def __init__(self):
        self._agent = None
        self._phrases: tuple[str, ...] = ()

    def pick(self, text: str, phrases: tuple[str, ...]) -> str | None:
        """The sentence Needle takes `text` to mean, of `phrases` (normalised); None when it isn't sure of any."""
        if phrases != self._phrases or self._agent is None:
            self._load(phrases)
        out = self._agent.complete(norm(text))
        calls = out.get("function_calls") or []
        chosen = (calls[0].get("arguments") or {}).get("phrase") if calls else None
        return norm(chosen) if isinstance(chosen, str) else None

    def _load(self, phrases: tuple[str, ...]):
        os.environ.setdefault("CACTUS_TELEMETRY", "0")
        try:
            import cactus
        except ImportError as e:
            raise RuntimeError("cactus-compute ontbreekt: draai `uv sync --extra needle`") from e
        tool = {
            "name": "run_flow",
            "description": "Voer de routine van het huis uit die bij de gesproken zin hoort.",
            "parameters": {"type": "object", "properties": {"phrase": {"type": "string", "enum": list(phrases)}},
                           "required": ["phrase"]},
            "triggers": list(phrases),
        }
        if self._agent is not None:
            self._agent.close()
        self._agent, self._phrases = cactus.Cactus(tools=[tool], stateless=True), phrases


_needle = Needle()


def match(text: str, triggers: list[dict], model: Needle | None = None) -> Result | None:
    """The trigger `text` means, as an ok result with action "flow"; a refusal when Needle can't be asked; None when
    no trigger is meant (or there are none), so whatever else was made of the sentence stands."""
    by_phrase = {norm(p): t for t in triggers for p in t.get("phrases", []) if norm(p)}
    if not by_phrase:
        return None
    t0 = time.time()
    try:
        with lock:
            phrase = (model or _needle).pick(text, tuple(by_phrase))
    except RuntimeError as e:
        log.warning("flow triggers not matched: %s", e)
        return None
    ms = round((time.time() - t0) * 1000)
    if phrase not in by_phrase:
        return None
    if not grounded(text, phrase):
        log.info("needle took %r for %r, but the words don't say so", text, phrase)
        return None
    trigger = by_phrase[phrase]
    return Result(True, text, action="flow", value={"trigger": trigger["id"], "name": trigger.get("name"), "phrase": phrase},
                  model_ms=ms)
