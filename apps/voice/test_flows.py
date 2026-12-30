import importlib.util
import json
from pathlib import Path

import pytest

import engines
import flows
from matcher import Matcher

TRIGGERS = [
    {"id": "t-home", "name": "Coming home", "phrases": ["ik ben thuis"]},
    {"id": "t-night", "name": "Good night", "phrases": ["welterusten", "ik ga slapen"]},
    {"id": "t-leave", "name": "Leaving home", "phrases": ["ik ga weg"]},
    {"id": "t-coffee", "name": "Start coffee", "phrases": ["koffie zetten"]},
]


class Picks:
    """Stands in for Needle: picks the sentence it is told to, and remembers what it was asked."""

    def __init__(self, phrase):
        self.phrase, self.asked = phrase, []

    def pick(self, text, phrases):
        self.asked.append((text, phrases))
        return self.phrase


@pytest.mark.parametrize("said, phrase", [
    ("ik ben thuisgekomen", "ik ben thuis"),
    ("ik ben weer thuis", "ik ben thuis"),
    ("maak koffie voor me", "koffie zetten"),
    ("ik ben weg", "ik ga weg"),
])
def test_grounded_when_the_words_say_so(said, phrase):
    assert flows.grounded(said, phrase)


@pytest.mark.parametrize("said, phrase", [
    ("ik ben niet thuis", "ik ben thuis"),  # Needle takes this for "ik ben thuis"
    ("hoe laat is het", "ik ben thuis"),  # only filler in common
    ("zet de tv aan", "koffie zetten"),
])
def test_not_grounded_otherwise(said, phrase):
    assert not flows.grounded(said, phrase)


def test_a_sentence_the_model_picks_names_the_trigger():
    model = Picks("ik ben thuis")
    r = flows.match("Ik ben thuisgekomen!", TRIGGERS, model)
    assert r.ok and r.action == "flow"
    assert r.value == {"trigger": "t-home", "name": "Coming home", "phrase": "ik ben thuis"}
    assert model.asked == [("Ik ben thuisgekomen!", ("ik ben thuis", "welterusten", "ik ga slapen", "ik ga weg", "koffie zetten"))]


def test_a_pick_the_words_dont_support_is_no_match():
    assert flows.match("ik ben niet thuis", TRIGGERS, Picks("ik ben thuis")) is None


def test_no_pick_and_no_triggers_are_no_match():
    assert flows.match("ik ben thuis", TRIGGERS, Picks(None)) is None
    assert flows.match("ik ben thuis", [], Picks("ik ben thuis")) is None


class Unavailable:
    def pick(self, text, phrases):
        raise RuntimeError("cactus-compute ontbreekt")


def test_without_needle_nothing_matches():
    assert flows.match("ik ben thuis", TRIGGERS, Unavailable()) is None


CATALOG = json.loads((Path(__file__).parent / "test_catalog.json").read_text())


def test_built_in_commands_win(monkeypatch):
    model = Picks("ik ga slapen")
    monkeypatch.setattr(flows, "_needle", model)
    m = Matcher({**CATALOG, "triggers": TRIGGERS})
    r, used = engines.run("rules", m, "doe de lichten in de woonkamer uit")
    assert (r.action, used) == ("lights_off", "rules")
    r, _ = engines.run("rules", m, "zet een timer voor vijf minuten")
    assert r.action == "timer"
    assert model.asked == []


def test_a_sentence_no_built_in_command_knows_can_start_a_flow(monkeypatch):
    monkeypatch.setattr(flows, "_needle", Picks("ik ga slapen"))
    r, used = engines.run("rules", Matcher({**CATALOG, "triggers": TRIGGERS}), "ik ga nu slapen", "woonkamer")
    assert (r.ok, r.action, r.value["trigger"], r.zones, used) == (True, "flow", "t-night", [], "needle")


def test_when_no_flow_is_meant_the_built_in_refusal_stands(monkeypatch):
    monkeypatch.setattr(flows, "_needle", Picks(None))
    r, _ = engines.run("rules", Matcher({**CATALOG, "triggers": TRIGGERS}), "zet de tv aan")
    assert not r.ok and r.reason == "bedoel je de lichten?"


needle = pytest.mark.skipif(importlib.util.find_spec("cactus") is None, reason="needs the needle extra")


@needle
@pytest.mark.parametrize("said, trigger", [
    ("ik ben thuis", "t-home"),
    ("ik ben thuisgekomen", "t-home"),
    ("ik ben weer thuis", "t-home"),
    ("welterusten", "t-night"),
    ("ik ga weg", "t-leave"),
    ("maak koffie voor me", "t-coffee"),
    ("ik ben niet thuis", None),
    ("wat is het weer morgen", None),
    ("hoe laat is het", None),
])
def test_needle(said, trigger):
    r = flows.match(said, TRIGGERS)
    assert (r.value["trigger"] if r else None) == trigger
