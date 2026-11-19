"""The timer alarms: ten short one-shot pieces (10-15 s each) that a ringing timer plays and repeats.

Run with the music skill's Python (~/.music-skill/.venv/bin/python) and its scripts on the path:
    PYTHONPATH=.agents/skills/music-production/scripts ~/.music-skill/.venv/bin/python tools/alarm-sounds/compose.py [id ...]
It writes <id>/song-<rev>.json beside this file; render.sh renders and copies them to apps/display/public/sounds.

Shared brief: a kitchen-timer alarm on a wall tablet across the room. It must be heard from the first beat (no fade-in),
stay pleasant when it repeats, end on a cadence with a natural decay, and differ from the other nine at a glance.
"""
import json
import sys
from pathlib import Path

from musiclib import expression
from musiclib.model import validate

HERE = Path(__file__).parent
REV = 'r6'


class Piece:
    def __init__(self, ident, title, style, bpm, bars, meter=(4, 4), tail=2.5, loud=False):
        self.id = ident
        self.p = {
            'schema': 'music-production/v1', 'title': title, 'version': f'1.0.{REV}',
            'brief': 'Timer alarm for a wall tablet across the room: heard from the first beat, pleasant on repeat, '
                     'a one-shot of 10-15 s that ends on a cadence and decays.',
            'style': style,
            'clock': {'bars': bars, 'meter': list(meter), 'tempo': [[0, bpm]], 'tail_seconds': tail},
            'sections': [], 'tracks': [], 'harmony': [], 'decisions': [],
            'mix': {'chain': 'bus', 'rules': 2, 'target_lufs': -9 if loud else -10, **({'loudness': 'loud'} if loud else {})},
        }
        self.bar = meter[0] * 4 / meter[1]
        words = json.loads((HERE / ident / 'association.json').read_text())
        self.assoc = {'source': words['source'], 'seed': words['seed'], 'words': words['words']}

    def section(self, ident, start, bars, intent):
        self.p['sections'].append({'id': ident, 'start_bar': start, 'bars': bars, 'intent': intent})

    def chords(self, *items):
        """(bar 1-based, beat, symbol) triples for review."""
        for bar, beat, sym in items:
            self.p['harmony'].append({'bar': bar, 'beat': beat, 'symbol': sym})

    def track(self, ident, role, program=0, bank=0, engine='soundfont', level=-24, pan=0.0, reverb=-18, drums=False,
              soundfont=None, patch=None, highpass=None, lowpass=16000, rng=(0, 127), **extra):
        t = {'id': ident, 'name': ident, 'role': role, 'engine': engine, 'program': program, 'bank': bank, 'drums': drums,
             'range': list(rng), 'notes': [], 'performance': {'notes': {}, 'cc': []},
             'mix': {'level_dbfs': level, 'level_mode': 'peak' if drums else 'active_rms', 'pan': pan,
                     'highpass': highpass or (30 if role == 'bass' or drums else 60), 'lowpass': lowpass,
                     'reverb_db': reverb, 'delay_db': None, 'eq': [], 'automation': []}}
        if soundfont:
            t['soundfont'] = soundfont
        if patch:
            t['patch'] = {'bank': patch[0], 'program': patch[1]}
        for k, v in extra.items():
            if k in ('surge', 'synth', 'kit'):
                t[k] = v
            elif k in ('legato', 'bend', 'bend_range', 'swing', 'offset_ms'):
                t['performance'][k] = v
            else:
                t['mix'][k] = v
        self.p['tracks'].append(t)
        return t

    def n(self, t, on, dur, pitch, vel=80, gate=1.0, phrase='main', art='normal'):
        ident = f"{t['id']}_b{int(on // self.bar):03d}_n{len(t['notes']):03d}"
        t['notes'].append({'id': ident, 'on': round(on, 4), 'duration': round(dur, 4), 'pitch': int(pitch),
                           'phrase': phrase, 'articulation': art})
        t['performance']['notes'][ident] = {'velocity': int(max(1, min(127, vel))), 'timing_ms': 0, 'gate': gate}

    def line(self, t, bar, notes, vel=80, gate=1.0, phrase='main'):
        """notes: (beat in bar, pitch or [pitches], duration[, velocity])"""
        for item in notes:
            beat, pitch, dur = item[:3]
            v = item[3] if len(item) > 3 else vel
            for p in (pitch if isinstance(pitch, (list, tuple)) else [pitch]):
                self.n(t, bar * self.bar + beat, dur, p, v, gate, phrase)

    def pedal(self, t, beats):
        for b in beats:
            t['performance']['cc'] += [[max(0, b - 0.02), 64, 0], [b + 0.06, 64, 100]] if b else [[0, 64, 100]]
        t['performance']['cc'].sort()

    def finish(self, whole, gives, plan, overrides=None, seed=7):
        self.p['association'] = {**self.assoc, 'whole': whole, 'gives': gives}
        self.p['plan'] = plan
        for t in self.p['tracks']:
            t['performance']['cc'].sort()
        expression.apply(self.p, overrides or {}, seed=seed, drift='time')
        validate(self.p)
        out = HERE / self.id / f'song-{REV}.json'
        out.write_text(json.dumps(self.p, indent=1))
        print(out)


# ---------------------------------------------------------------------------------------------------------------------
def belltower():
    s = Piece('belltower', 'Bell Tower Auction', 'orchestral/minimalist', 120, 5, tail=5)
    s.section('bidding', 0, 4, 'The chime tune: a call, a climb, a fall and the answer home')
    s.section('sold', 4, 1, 'Sold: the whole tower on one C major chord over the bass drum')
    bells = s.track('bells', 'melody', 14, soundfont='vcsl', patch=(0, 14), level=-17, reverb=-14, rng=(60, 77))
    obells = s.track('obells', 'countermelody', 9, soundfont='iowa_perc', patch=(0, 9), level=-26, pan=0.25, reverb=-14, rng=(84, 101))
    crot = s.track('crotales', 'texture', 9, soundfont='iowa_perc', patch=(0, 10), level=-27, pan=-0.3, reverb=-14, rng=(84, 108))
    timp = s.track('timpani', 'bass', 47, soundfont='vcsl', patch=(0, 47), level=-23, reverb=-16, rng=(38, 59))
    kit = s.track('bassdrum', 'drums', 0, soundfont='vcsl', patch=(128, 48), drums=True, level=-17, reverb=-14, rng=(27, 60))
    # One bell at a time, each let go as the next is struck, so neighbouring bells never ring together.
    tune = {0: [(0, 72), (1, 67), (2, 69), (3, 64)],          # the call: C G A E
            1: [(0, 65), (1, 69), (2, 72), (3, 77)],          # the bid climbs: F A C F
            2: [(0, 76), (1, 72), (2, 74), (3, 71)],          # and falls back: E C D B
            3: [(0, 72, 2), (2, 67), (3, 72)]}                # home: C, G, C
    for bar, ns in tune.items():
        s.line(bells, bar, [(b, p, (n[0] if n else 1) * 0.95, 104 if b == 0 else 88) for b, p, *n in ns])
    for bar in (2, 3):                                        # orchestra bells two octaves up answer the fall and the return
        s.line(obells, bar, [(b, p + 24, 0.45, 76) for b, p, *n in tune[bar]])
    for bar, notes in {0: [(0, 48)], 1: [(0, 41)], 2: [(0, 45), (2, 43)], 3: [(0, 48), (2, 43)]}.items():
        s.line(timp, bar, [(b, p, 1.8, 90) for b, p in notes])
    s.line(bells, 4, [(0, [60, 64, 67, 72], 2.5, 112)])
    s.line(crot, 4, [(0, 96, 2, 100), (0.5, 91, 2, 90), (1, 100, 2, 86), (1.5, 108, 2, 82)])
    s.line(timp, 4, [(0, 48, 2.5, 116)])
    s.line(kit, 4, [(0, 36, 2, 112), (0, 57, 1, 100)])
    s.chords((1, 0, 'C6'), (2, 0, 'F'), (3, 0, 'Am'), (3, 2, 'G'), (4, 0, 'C'), (4, 2, 'G'), (4, 3, 'C'), (5, 0, 'C'))
    s.p['decisions'] += ['parallels: the timpani doubles the bells\' bass notes; not independent voices.',
                         'melody_durations:obells: short equal strokes echoing the bells, meant.']
    s.finish(
        'A village auction held in the bell tower: the auctioneer calls, the bids climb like mercury in a thermometer, a step '
        'up the banister at a time, then fall back as the bidders hesitate. Beetles and a mantis scuttle in the rafters, salted '
        'soup wafts up from a ladle, ruffling the whittler who carved the bell frame, and a bison-heavy drum seals the sale.',
        [{'level': 'form', 'what': 'the auction: a call, a climbing bid, a fall, the answer home, then one "sold" strike', 'where': 'bars 1-5'},
         {'level': 'melody', 'what': 'the thermometer: the bid climbs F-A-C-F up the banister, the tune\'s highest bell', 'where': 'bar 2'},
         {'level': 'harmony', 'what': 'one key, C major, so the bells ring clean: C6, F, Am-G, C', 'where': 'bars 1-5'},
         {'level': 'sounds', 'what': 'the bison: concert bass drum, choked clash cymbals and timpani under the last chord', 'where': 'bar 5'}],
        {'identity': 'A four-bar tubular-bell tune, one bell at a time, sealed by a full C major strike.',
         'high_point': {'section': 'sold', 'means': 'every bell, crotales, timpani, bass drum and cymbals struck together'},
         'sections': [{'section': 'bidding', 'sounds': ['bells', 'obells', 'timpani'], 'leads': 'bells'},
                      {'section': 'sold', 'sounds': ['bells', 'crotales', 'timpani', 'bassdrum'], 'leads': 'bells',
                       'differs': 'all instruments at once on one chord, then ringing'}]},
        seed=12)


def sunrise():
    s = Piece('sunrise', 'Watermill Circus', 'orchestral/cinematic', 150, 10, meter=(6, 8), tail=2.5)
    s.section('mill', 0, 2, 'The watermill turns: rolling spiccato strings, the hen clucks')
    s.section('waking', 2, 4, 'The horn rises over the turning strings')
    s.section('circus', 6, 2, 'The circus brass: bVII and the dominant')
    s.section('arrival', 8, 2, 'D major arrival with glockenspiel feathers')
    spic = s.track('strings', 'rhythm', 48, soundfont='vsco', patch=(0, 45), level=-22, reverb=-15, rng=(48, 86), automation=[[0, 3], [5.9, 3], [6.5, 0]])
    low = s.track('lowstrings', 'bass', 48, soundfont='vsco', patch=(0, 48), level=-24, reverb=-15, rng=(36, 55), offset_ms=-60)
    oboe = s.track('oboe', 'countermelody', 68, soundfont='vsco', patch=(1, 68), level=-24, pan=0.25, reverb=-14, rng=(70, 93))
    horn = s.track('horn', 'melody', 60, soundfont='vsco', patch=(0, 60), level=-19, pan=-0.2, reverb=-14, rng=(55, 77))
    tpt = s.track('trumpet', 'melody', 56, soundfont='vsco', patch=(0, 56), level=-19, pan=0.15, reverb=-14, rng=(64, 84))
    brass = s.track('brass', 'harmony', 61, soundfont='vsco', patch=(0, 62), level=-22, pan=-0.1, reverb=-14, rng=(45, 72))
    timp = s.track('timpani', 'accent', 47, soundfont='vcsl', patch=(0, 47), level=-22, reverb=-15, rng=(38, 59))
    glock = s.track('glock', 'texture', 9, soundfont='vsco', patch=(0, 9), level=-26, pan=0.3, reverb=-12, rng=(79, 100))
    # chord per bar: (root for the low strings, ostinato tones low-mid-high)
    plan = [('D', 38, (50, 57, 62, 66)), ('D', 38, (50, 57, 62, 66)), ('G', 43, (55, 59, 62, 67)), ('D', 38, (54, 57, 62, 66)),
            ('Bm', 47, (54, 59, 62, 66)), ('G', 43, (55, 59, 62, 67)), ('C', 36, (52, 55, 60, 64)), ('A7', 45, (52, 55, 61, 64)),
            ('D', 38, (50, 57, 62, 66)), ('D', 38, (50, 57, 62, 66))]
    for bar, (sym, root, (a, b, c, d)) in enumerate(plan[:9]):
        s.chords((bar + 1, 0, sym))
        fig = [a, b, c, b, d, c] if bar % 2 == 0 else [a, c, b, d, c, b]
        if bar == 8:
            fig = [a, b, c, d, c, d]
        s.line(spic, bar, [(i * 0.5, p, 0.45, 92 if i in (0, 3) else 74) for i, p in enumerate(fig)])
        s.line(low, bar, [(0, [root, root + 12] if root < 44 else root, 2.9, 84 if bar >= 2 else 74)])
    s.line(low, 9, [(0, [38, 50], 3, 80)])
    s.line(oboe, 1, [(1.5, 81, 0.4, 92), (2.0, 81, 0.4, 84), (2.5, 83, 0.4, 96)])                     # cluck cluck cluck
    s.line(oboe, 3, [(1.5, 81, 0.4, 92), (2.0, 81, 0.4, 84), (2.5, 86, 0.4, 100)])
    mel = {2: [(0, 62, 1.0), (1.0, 67, 0.5), (1.5, 71, 1.5)], 3: [(0, 69, 1.0), (1.0, 66, 0.5), (1.5, 62, 1.5)],
           4: [(0, 66, 1.0), (1.0, 71, 0.5), (1.5, 74, 1.5)], 5: [(0, 74, 1.0), (1.0, 71, 0.5), (1.5, 67, 1.0), (2.5, 69, 0.5)],
           8: [(0, 69, 3.0)]}
    for bar, ns in mel.items():
        s.line(horn, bar, ns, vel=90 + (bar - 2) * 3)
    s.line(tpt, 6, [(0, 67, 0.5, 96), (0.5, 72, 0.5, 100), (1.0, 76, 0.5, 104), (1.5, 79, 1.5, 112)])
    s.line(tpt, 7, [(0, 76, 0.45, 104), (0.5, 76, 0.45, 100), (1.0, 76, 0.45, 106), (1.5, 73, 1.5, 110)])
    s.line(tpt, 8, [(0, 74, 3.0, 118)])
    s.line(brass, 6, [(0, [52, 55, 60, 64], 1.0, 104), (1.5, [52, 55, 60, 64], 1.2, 108)])
    s.line(brass, 7, [(0, [52, 55, 61, 64], 1.0, 106), (1.5, [52, 55, 61, 64, 67], 1.2, 112)])
    s.line(brass, 8, [(0, [50, 57, 62, 66], 3.0, 118)])
    s.line(timp, 6, [(0, 48, 1.0, 90), (1.5, 48, 1.0, 84)])
    s.line(timp, 7, [(i * 0.25, 45, 0.25, 70 + i * 4) for i in range(12)])
    s.line(timp, 8, [(0, 50, 3.0, 120)])
    s.line(glock, 8, [(1.5, 86, 1.0, 90), (2.0, 90, 1.0, 92), (2.5, 93, 1.5, 96)])
    s.line(glock, 9, [(0, 98, 2.5, 100)])
    s.p['decisions'] += ['melody_durations:oboe: the hen clucks in equal staccato notes on purpose.',
                        'parallels: the timpani doubles the bass of the arrival, not an independent voice.',
                        'transposed_samples: the VSCO horn is sampled sparsely; its stretched notes are accepted.']
    s.finish(
        'Dawn on a farm: the watermill starts turning in the wheat, a hen clucks, and a frizzy-haired kid with a cowlick '
        'runs out to the circus that went up overnight from a blueprint: a striped cone of a tent, a manatee in an aquarium '
        'tank, an acrobat light as a feather landing in the mesh net.',
        [{'level': 'rhythm', 'what': 'the watermill: rolling spiccato eighths in 6/8 throughout', 'where': 'strings, bars 1-9'},
         {'level': 'melody', 'what': 'the hen: three staccato repeated oboe notes, later the trumpets\' repeated E', 'where': 'bars 2, 4, 8'},
         {'level': 'harmony', 'what': 'the circus: a bVII (C major) brass chord before the dominant', 'where': 'bars 7-8'},
         {'level': 'sounds', 'what': 'the feather: glockenspiel rising over the final chord', 'where': 'bars 9-10'}],
        {'identity': 'A rolling 6/8 string watermill under a rising horn, crowned by a circus brass turn to D.',
         'high_point': {'section': 'arrival', 'means': 'trumpet, horn, brass and timpani land together on D after the bVII-V turn'},
         'sections': [{'section': 'mill', 'sounds': ['strings', 'lowstrings', 'oboe'], 'leads': 'oboe'},
                      {'section': 'waking', 'sounds': ['strings', 'lowstrings', 'horn', 'oboe'], 'leads': 'horn'},
                      {'section': 'circus', 'sounds': ['strings', 'lowstrings', 'trumpet', 'brass', 'timpani'], 'leads': 'trumpet',
                       'dynamics': 'louder', 'differs': 'brass enters on bVII'},
                      {'section': 'arrival', 'sounds': ['strings', 'lowstrings', 'horn', 'trumpet', 'brass', 'timpani', 'glock'],
                       'leads': 'trumpet'}]},
        seed=21)
    



def steelpan():
    s = Piece('steelpan', 'Junkyard Pan', 'latin/calypso-soca', 126, 6, tail=2.5)
    s.section('hook', 0, 4, 'The pan hook with its pouncing octave leaps')
    s.section('printer', 4, 2, 'A rattling marimba bar, then the hook pounces to the top')
    pan = s.track('pan', 'melody', 114, soundfont='steel_drum', patch=(0, 114), level=-17, reverb=-17, rng=(54, 89))
    mar = s.track('marimba', 'rhythm', 12, soundfont='vcsl', patch=(0, 12), level=-23, pan=-0.25, reverb=-18, rng=(48, 84))
    bass = s.track('bass', 'bass', 12, soundfont='vcsl', patch=(0, 12), level=-21, reverb=-24, rng=(36, 60))
    perc = s.track('perc', 'drums', 0, soundfont='vcsl_world', patch=(128, 25), drums=True, level=-17, reverb=-20, rng=(35, 84))
    chords = [('F', 41, [65, 69, 72]), ('Bb', 46, [65, 70, 74]), ('C', 36, [64, 67, 72]), ('F', 41, [65, 69, 72]),
              ('Bb', 46, [65, 70, 74]), ('F', 41, [65, 69, 72])]
    hook = {0: [(0, 72, .5), (.5, 77, .5), (1, 72, .5), (1.5, 77, .75), (2.5, 76, .5), (3, 74, .5), (3.5, 72, .5)],
            1: [(0, 74, .5), (.5, 70, .5), (1, 74, .5), (1.5, 82, .75), (2.5, 81, .5), (3, 79, .5), (3.5, 77, .5)],
            2: [(0, 76, .5), (.5, 72, .5), (1, 76, .5), (1.5, 79, 1), (2.5, 84, .5), (3, 82, .5), (3.5, 79, .5)],
            3: [(0, 81, 1.5), (1.5, 77, .5), (2, 72, 1)],
            4: [(0, 74, .5), (.5, 77, .5), (1, 82, 1), (2, 79, .5), (2.5, 76, .5), (3, 79, .5), (3.5, 84, .5)],
            5: [(0, 77, .5), (.5, 72, .5), (1, 77, .5), (1.5, 89, 2.5)]}
    for bar, ns in hook.items():
        s.line(pan, bar, [(b, p, d, 104 if p >= 82 else 92) for b, p, d in ns])
    for bar, (sym, root, ch) in enumerate(chords):
        if bar == 4:
            s.chords((5, 0, 'Bb'), (5, 2, 'C'))
            for i in range(16):                                                     # the printer: a rattling sixteenth run
                tones = [58, 62, 65, 70] if i < 8 else [60, 64, 67, 72]
                s.n(mar, 4 * 4 + i * .25, .2, tones[i % 4] + (12 if i % 8 >= 4 else 0), 70 + i * 2)
            s.line(bass, bar, [(0, 46, 1.5, 96), (1.5, 46, .5, 80), (2, 48, 1.5, 96), (3.5, 43, .5, 84)])
            continue
        s.chords((bar + 1, 0, 'C7' if sym == 'C' else sym))
        if bar == 5:
            s.line(mar, bar, [(0, ch, 1.5, 96), (1.5, [c + 12 for c in ch], 2.5, 100)])
            s.line(bass, bar, [(0, root, 1.5, 100), (1.5, root, 2.5, 100)])
            continue
        s.line(mar, bar, [(b, ch, .3, 82 if b % 1 else 70) for b in (.5, 1.5, 2.5, 3.5)])
        s.line(bass, bar, [(0, root, 1.4, 100), (1.5, root + 7 if root < 46 else root - 5, 1.4, 88), (3, root + 12, .9, 92)])
    for bar in range(6):                                                            # soca pump: frame drum on every beat
        end = 2 if bar == 5 else 4
        for b in range(end):
            s.n(perc, bar * 4 + b, .4, 35, 104 if b % 2 == 0 else 96)
        for i in range(end * 4):
            s.n(perc, bar * 4 + i * .25, .1, 71, 84 if i % 2 else 56)
        for b in (.5, 1.5, 2.5, 3.5)[:end]:
            s.n(perc, bar * 4 + b, .2, 56, 76)
        if end == 4:
            s.line(perc, bar, [(1, 39, .2, 92), (3, 39, .2, 96), (1.75, 64, .2, 80), (2.5, 63, .2, 84), (3.5, 64, .2, 76)])
    s.line(perc, 5, [(0, 80, 2, 100)])
    s.p['decisions'] += ['stiffness:marimba: offbeat comping chords struck together, as calypso comping is played; meant.',
                        'transposed_samples: the pan reaches its top F; accepted.']
    s.finish(
        'A junkyard on a ridge where someone hammers an oil cylinder into a steel pan. A squirrel pounces from drum to drum, '
        'a draft carries cinnamon from a food stall, a dancer shakes a lion\'s mane wig, the beat pumps and stretches like '
        'elastic, an old printer rattles out the party flyer and a cucumber drink sweats in the sun.',
        [{'level': 'melody', 'what': 'the squirrel\'s pounce: octave and fifth leaps in the hook, the last to the pan\'s top F', 'where': 'pan, bars 1-6'},
         {'level': 'rhythm', 'what': 'the pump: a frame drum on every beat; the elastic: a 3+3+2 marimba bass', 'where': 'bars 1-6'},
         {'level': 'form', 'what': 'the printer: one rattling sixteenth marimba bar before the final pounce', 'where': 'bar 5'},
         {'level': 'sounds', 'what': 'junkyard metal: steel pan, cowbell, finger cymbal on the end', 'where': 'all'}],
        {'identity': 'A steel-pan calypso hook that pounces up octaves over a pumping frame drum.',
         'high_point': {'section': 'printer', 'means': 'the pan leaps to its top F after the rattling marimba run'},
         'sections': [{'section': 'hook', 'sounds': ['pan', 'marimba', 'bass', 'perc'], 'leads': 'pan'},
                      {'section': 'printer', 'sounds': ['pan', 'marimba', 'bass', 'perc'], 'leads': 'pan',
                       'differs': 'marimba runs in sixteenths, then the hook ends on its highest note'}]},
        seed=31)


def arcade():
    s = Piece('arcade', 'Sunken Arcade', 'electronic/chiptune', 150, 7, tail=1.5, loud=True)
    s.section('latch', 0, 2, 'Picking the latch: a rising pulse, then the click open')
    s.section('game', 2, 4, 'The hook takes hairpin turns: C, A-flat, B-flat, C')
    s.section('win', 6, 1, 'The win flourish')
    lead = s.track('lead', 'melody', 80, engine='synth', level=-18, reverb=-22, synth={'preset': 'chip_square'}, rng=(60, 100))
    arp = s.track('arp', 'harmony', 81, engine='synth', level=-26, pan=-0.2, reverb=-22, synth={'preset': 'chip_arp'}, rng=(55, 100))
    bass = s.track('bass', 'bass', 38, engine='synth', level=-21, reverb=None, synth={'preset': 'chip_triangle'}, rng=(28, 60))
    noise = s.track('noise', 'drums', 0, engine='synth', level=-22, reverb=None, synth={'preset': 'chip_noise'}, rng=(36, 100))
    pick = s.track('pick', 'accent', 80, engine='synth', level=-19, pan=0.2, reverb=-22, synth={'preset': 'chip_pulse12'}, rng=(60, 100))
    for b in range(4):                                                              # the latch: one tooth higher each beat
        for i in range(4):
            s.n(pick, b + i * .25, .18, 72 + b, 80 + b * 6)
    s.line(pick, 1, [(i * .25, p, .2, 100) for i, p in enumerate([72, 76, 79, 84, 88, 91, 96])])
    s.line(noise, 0, [(b, 96, .08, 60) for b in range(4)])
    s.line(noise, 1, [(0, 84, .5, 96), (1.75, 60, 2.25, 80)])
    s.line(bass, 1, [(0, 36, .5, 100), (1.75, 43, .25, 90), (2, 48, .5, 100), (3, 36, .5, 100)])
    s.chords((1, 0, 'C'), (2, 0, 'C'))
    keys = [(2, 60, 'C'), (3, 56, 'Ab'), (4, 58, 'Bb'), (5, 72, 'C')]
    for bar, r, sym in keys:
        s.chords((bar + 1, 0, sym))
        top = r + 12 if r < 72 else r
        s.line(lead, bar, [(0, top, .5, 100), (.5, top - 5, .25, 86), (.75, top, .25, 92), (1, top + 4, .5, 100), (1.5, top + 7, .5, 104),
                           (2, top + 12, .75, 112), (2.75, top + 7, .25, 92), (3, top + 4, .5, 98), (3.5, top + 2, .5, 92)])
        s.line(arp, bar, [(0, [r + 12, r + 16, r + 19], 2, 84), (2, [r + 12, r + 16, r + 19, r + 24], 2, 90)])
        rb = r if r < 72 else 60
        s.line(bass, bar, [(i * .5, rb - 24 + (12 if i % 2 else 0), .45, 100) for i in range(8)])
        for b in range(4):
            s.n(noise, bar * 4 + b, .25, 48 if b % 2 == 0 else 72, 104 if b % 2 == 0 else 96)
            s.n(noise, bar * 4 + b + .5, .08, 96, 70)
    s.chords((7, 0, 'C'))
    s.line(lead, 6, [(0, 84, .25, 100), (.25, 88, .25, 104), (.5, 91, .25, 108), (.75, 96, 2.25, 116)])
    s.line(arp, 6, [(0, [72, 76, 79, 84], 2.5, 96)])
    s.line(bass, 6, [(0, 36, .5, 110), (.75, 48, 2.25, 104)])
    s.line(noise, 6, [(0, 48, .25, 110), (.75, 72, .5, 104)])
    s.p['decisions'] += ['stiffness:arp: the chip arpeggiator turns each held block into a stepped arpeggio; meant.',
                        'builtin_preset:lead: the built-in chip square is the exact 8-bit wave wanted.', 'builtin_preset:arp: the built-in arpeggiator steps like a chip.', 'builtin_preset:pick: the 12.5% pulse is the exact chip wave wanted.']
    s.finish(
        'A diver in a wetsuit scurries through an arcade sunk in gravy-brown water that ferments with bubbles. Air leaks '
        'from a vent; she grips a paperclip, picks the latch of a cabinet and hoists it open. The crew huddles round as the '
        'game boots and the racer on screen takes hairpin turn after hairpin turn.',
        [{'level': 'form', 'what': 'the latch: a pick rising one tooth a beat, the click open, then the game', 'where': 'bars 1-2'},
         {'level': 'harmony', 'what': 'hairpin turns: the hook jumps C, A-flat, B-flat, C', 'where': 'bars 3-6'},
         {'level': 'rhythm', 'what': 'the scurry: sixteenth arpeggios and octave-bouncing eighths in the bass', 'where': 'bars 3-6'},
         {'level': 'sounds', 'what': 'bubbles and vents: chip noise for the drums and the hiss on the click', 'where': 'all'}],
        {'identity': 'A chip-tune hook that jumps keys like hairpin turns after a lock-picking intro.',
         'high_point': {'section': 'win', 'means': 'the hook returns to C an octave up and ends on a flourish to C7'},
         'sections': [{'section': 'latch', 'sounds': ['pick', 'noise', 'bass'], 'leads': 'pick'},
                      {'section': 'game', 'sounds': ['lead', 'arp', 'bass', 'noise'], 'leads': 'lead'},
                      {'section': 'win', 'sounds': ['lead', 'arp', 'bass', 'noise'], 'leads': 'lead', 'register': {'lead': 'higher'}}]},
        overrides={'lead': None, 'arp': None, 'bass': None, 'noise': None, 'pick': None}, seed=41)


def nightdrive():
    s = Piece('nightdrive', 'Coast Road Lamp', 'electronic/synthwave', 108, 5, tail=3.5, loud=True)
    s.section('road', 0, 2, 'The hook over A minor and F')
    s.section('open', 2, 3, 'The hook climbs over C and G and lands home on A minor')
    lead = s.track('lead', 'melody', 81, engine='surge', level=-17, reverb=-14, surge={'preset': 'smooth_lead'}, rng=(64, 88))
    arp = s.track('arp', 'texture', 88, engine='surge', level=-25, pan=0.25, reverb=-14, surge={'preset': 'bell_pluck'}, rng=(55, 84),
                  delay={'beats': .75, 'feedback': .25, 'send_db': -16, 'ping_pong': True})
    pad = s.track('pad', 'harmony', 89, engine='surge', level=-27, pan=-0.1, reverb=-14, surge={'preset': 'juno_60_strings'}, rng=(52, 76))
    bass = s.track('bass', 'bass', 38, engine='synth', level=-20, reverb=None, synth={'preset': 'synthwave_bass'}, rng=(28, 52))
    drums = s.track('drums', 'drums', 0, engine='drum_synth', drums=True, level=-17, reverb=-22, kit={'style': '909', 'gated_ms': 280}, rng=(35, 51))
    # Plain triads, voiced so each moves to the next by the nearest notes.
    chords = [('Am', 33, [57, 60, 64]), ('F', 29, [57, 60, 65]), ('C', 36, [55, 60, 64]), ('G', 31, [55, 59, 62]), ('Am', 33, [57, 60, 64])]
    for bar, (sym, root, ch) in enumerate(chords):
        s.chords((bar + 1, 0, sym))
        last = bar == 4
        s.line(pad, bar, [(0, ch, 2 if last else 4, 84)])
        s.line(bass, bar, [(0, root, 2.5, 104)] if last else
               [(i * .5, root + (12 if i % 2 else 0), .4, 100 if i % 2 == 0 else 84) for i in range(8)])
        up = ch + [ch[0] + 12]
        s.line(arp, bar, [(i * .25, up[i % 4] + (12 if i % 8 >= 4 else 0), .2, 88 if i % 4 == 0 else 70)
                          for i in range(4 if last else 16)])
    hook = {0: [(0, 76, .5), (.5, 79, .5), (1, 81, 1.5), (2.5, 79, .5), (3, 76, 1)],
            1: [(0, 77, .5), (.5, 76, .5), (1, 72, 1.5), (2.5, 74, .5), (3, 76, 1)],
            2: [(0, 76, .5), (.5, 79, .5), (1, 84, 1.5), (2.5, 83, .5), (3, 79, 1)],
            3: [(0, 79, .5), (.5, 81, .5), (1, 83, 2), (3, 86, 1)],
            4: [(0, 81, 2.5)]}
    for bar, ns in hook.items():
        s.line(lead, bar, ns, vel=96 + bar * 4)
    for bar in range(4):
        s.line(drums, bar, [(0, 36, .3, 112), (1.5, 36, .3, 92), (2, 36, .3, 104), (1, 38, .3, 108), (3, 38, .3, 112)]
               + [(i * .5, 42, .1, 84 if i % 2 else 64) for i in range(8)])
    s.line(drums, 3, [(3.5, 38, .1, 96), (3.75, 38, .1, 104)])
    s.line(drums, 4, [(0, 36, .5, 116), (0, 49, 2, 104)])
    s.p['decisions'] += ['parallels: lead and bass are a melody over an octave pulse, not independent voices.',
                         'builtin_preset:bass: the built-in synthwave bass is the pulsing octave bass the style wants.']
    s.finish(
        'A night drive along the coast: palm trees, an empty playground under a single lamp, a parking ticket flapping on '
        'the windscreen. Traffic crawls like a tortoise, then the road opens wide as a savanna. A diamond on the dashboard '
        'throws flint sparks of passing lights; outside a diner a man in a monocle sweeps with a broom and a bucket squeaks.',
        [{'level': 'sounds', 'what': 'the diamond: a bell-pluck arpeggio of the chord, with ping-pong echoes', 'where': 'arp, bars 1-5'},
         {'level': 'melody', 'what': 'the road opening: the same hook answered a fourth higher over C, climbing to D before home', 'where': 'bars 3-4'},
         {'level': 'harmony', 'what': 'the coast road: Am-F-C-G and home to A minor, plain triads', 'where': 'bars 1-5'},
         {'level': 'rhythm', 'what': 'the tortoise: a laid-back 108 bpm with a gated snare', 'where': 'drums'}],
        {'identity': 'A synthwave hook stated over Am-F, answered higher over C-G, and brought home.',
         'high_point': {'section': 'open', 'means': 'the hook climbs to C6 and D6 over C and G before A minor'},
         'sections': [{'section': 'road', 'sounds': ['lead', 'arp', 'pad', 'bass', 'drums'], 'leads': 'lead'},
                      {'section': 'open', 'sounds': ['lead', 'arp', 'pad', 'bass', 'drums'], 'leads': 'lead', 'register': {'lead': 'higher'}}]},
        overrides={'arp': None, 'bass': None}, seed=52)


def jig():
    s = Piece('jig', 'Kingfisher Bazaar', 'folk/celtic', 174, 11, meter=(6, 8), tail=2)
    s.section('a', 0, 4, 'The kingfisher tune')
    s.section('a2', 4, 6, 'The tune again with darting cuts, the nettle hop and the run home')
    s.section('end', 10, 1, 'The otter rolls in the harp')
    rec = s.track('recorder', 'melody', 74, soundfont='vcsl_winds', patch=(0, 74), level=-18, reverb=-15, rng=(70, 98))
    harp = s.track('harp', 'harmony', 46, soundfont='vcsl_world', patch=(0, 46), level=-22, pan=-0.2, reverb=-15, rng=(38, 81), highpass=36)
    perc = s.track('bodhran', 'drums', 0, soundfont='vcsl_world', patch=(128, 25), drums=True, level=-19, pan=0.15, reverb=-19, rng=(35, 80))
    tune = {0: [81, 78, 81, 86, 81, 78], 1: [79, 83, 86, 83, 79, 83], 2: [81, 78, 74, 76, 78, 79],
            3: [(0, 81, 1), (1, 83, .5), (1.5, 81, .5), (2, 76, .5), (2.5, 73, .5)],
            4: [(0, 83, .25), (.25, 81, .25), (.5, 78, .5), (1, 81, .5), (1.5, 86, .5), (2, 88, .5), (2.5, 86, .5)],
            5: [(0, 83, .5), (.5, 79, .5), (1, 83, .5), (1.5, 86, 1), (2.5, 83, .5)],
            6: [(0, 81, .5), (.5, 79, .5), (1, 78, .5), (1.5, 76, .5), (2, 73, .5), (2.5, 76, .5)],
            7: [(0, 74, .5), (1, 86, .5, 112), (1.5, 78, .5), (2, 81, .5), (2.5, 85, .5)],
            8: [(0, 86, .5), (.5, 83, .5), (1, 79, .5), (1.5, 81, .5), (2, 85, .5), (2.5, 88, .5)],
            9: [(0, 86, 2.5, 108)]}
    for bar, ns in tune.items():
        if isinstance(ns[0], int):
            ns = [(i * .5, p, .5) for i, p in enumerate(ns)]
        s.line(rec, bar, [(n[0], n[1], n[2] * .9, n[3] if len(n) > 3 else (96 if n[0] in (0, 1.5) else 82)) for n in ns])
    chords = ['D', 'G', 'D', 'A', 'D', 'G', 'A', 'D', 'G', 'D']
    tones = {'D': (38, [62, 66, 69]), 'G': (43, [62, 67, 71]), 'A': (45, [61, 64, 69])}
    for bar, sym in enumerate(chords):
        s.chords((bar + 1, 0, sym))
        root, ch = tones[sym]
        if bar == 8:
            s.chords((9, 1.5, 'A'))
            s.line(harp, bar, [(0, 43, 1, 90), (1, [62, 67, 71], .5, 74), (1.5, 45, 1, 90), (2.5, [61, 64, 69], .5, 74)])
        elif bar == 9:
            s.line(harp, bar, [(i * .125, p, 3 - i * .125, 80 + i * 2) for i, p in enumerate([38, 45, 50, 54, 57, 62, 66, 69, 74])])
        else:
            s.line(harp, bar, [(0, root, 1, 92), (1, ch, .5, 72), (1.5, root + 7, 1, 84), (2.5, ch, .5, 70)])
    s.p['decisions'] += ['low_intervals: the fourth A2-D3 is a passing step of the harp roll, not a held voicing.', 'sections_alike:a+a2: a2 is the varied repeat a jig plays; it adds the cuts, the hop and the high E.',
                        'stiffness:harp: the oom-pah of a jig accompaniment; the harp rings its chords together.']
    for bar in range(10):
        hits = [(0, 35, .5, 104), (.5, 37, .25, 64), (1, 37, .25, 72), (1.5, 35, .5, 96), (2, 37, .25, 64), (2.5, 37, .25, 76)]
        if bar == 7:
            hits.append((1, 39, .2, 100))                                           # the nettle hop
        if bar == 9:
            hits = [(0, 35, 1, 112), (0, 80, 2, 96)]
        s.line(perc, bar, hits)
    s.finish(
        'A riverside bazaar under an electricity pylon: a kingfisher darts past the pineapple stall, an otter rolls in the '
        'water and children giggle. A beehive whirrs, a man slouching by the cactus pots steps in the nettles and hops, '
        'and his binoculars swing on their strap.',
        [{'level': 'melody', 'what': 'the kingfisher: darting runs and sixteenth cuts in a soprano recorder jig', 'where': 'recorder, bars 1-10'},
         {'level': 'rhythm', 'what': 'the nettle hop: an accented jump on the second eighth-group with a clap', 'where': 'bar 8'},
         {'level': 'form', 'what': 'the otter roll: a low-to-high harp roll as the ending', 'where': 'bar 10'},
         {'level': 'sounds', 'what': 'the beehive whirr: bodhran-like frame drum rolling under the tune', 'where': 'bodhran'}],
        {'identity': 'A bright recorder jig in D over harp and frame drum, ending on a harp roll.',
         'high_point': {'section': 'a2', 'means': 'the tune climbs to its high E and D after the nettle hop'},
         'sections': [{'section': 'a', 'sounds': ['recorder', 'harp', 'bodhran'], 'leads': 'recorder'},
                      {'section': 'a2', 'sounds': ['recorder', 'harp', 'bodhran'], 'leads': 'recorder',
                       'differs': 'the same tune with darting cuts, the nettle hop and a climb to high E'}]},
        seed=61)


def vibes():
    s = Piece('vibes', 'Terracotta Billiards', 'jazz/swing', 160, 8, tail=3)
    s.section('head', 0, 5, 'A riff on F6, Bb7 and F6, then a turn through D7 and Gm7')
    s.section('taxi', 5, 3, 'The taxi honks twice over C7; the band lands on F6/9')
    vib = s.track('vibes', 'melody', 11, soundfont='vcsl', patch=(0, 11), level=-17, reverb=-15, rng=(65, 89), swing={'ratio': .64, 'unit': .5})
    bass = s.track('bass', 'bass', 32, soundfont='bass_sneaky', patch=(0, 32), level=-19, reverb=-22, rng=(34, 55), swing={'ratio': .64, 'unit': .5})
    drums = s.track('drums', 'drums', 0, soundfont='rusty', patch=(0, 0), drums=True, level=-19, reverb=-20, rng=(35, 59), swing={'ratio': .66, 'unit': .5})
    brass = s.track('brass', 'accent', 61, soundfont='vsco', patch=(0, 62), level=-20, pan=0.2, reverb=-15, rng=(50, 77))
    riff = [(0, 69, .5), (.5, 72, .5), (1, 74, .5), (1.5, 77, 1.5), (3, 74, .5), (3.5, 72, .5)]      # A C D F: all of F6
    line = {0: riff,
            1: [(b, 68 if p == 69 else p, d) for b, p, d in riff],                                      # Ab C D F: Bb9
            2: riff,
            3: [(0, 78, .5), (.5, 81, .5), (1, 84, 1.5), (2.5, 81, .5), (3, 78, 1)],                   # F# A C over D7
            4: [(0, 77, .5), (.5, 74, .5), (1, 70, .5), (1.5, 74, .5), (2, 77, 1.5), (3.5, 76, 1)],   # pushes into C7
            5: [(.5, 79, .5), (1, 82, .5), (1.5, 79, .5), (2, 76, 1)],
            6: [(0, 65, 3.5, 92), (.25, 69, 3.25, 94), (.5, 74, 3, 96), (.75, 79, 2.75, 100), (1, 84, 3, 108), (2, 89, 2, 112)]}
    for bar, ns in line.items():
        s.line(vib, bar, [(n[0], n[1], n[2], n[3] if len(n) > 3 else (100 if n[0] % 1 else 88)) for n in ns])
    for bar, sym in enumerate(['F6', 'Bb7', 'F6', 'D7', 'Gm7', 'C7', 'F6/9']):
        s.chords((bar + 1, 0, sym))
    walk = {0: [41, 45, 48, 50], 1: [46, 50, 53, 52], 2: [41, 45, 48, 51], 3: [50, 54, 45, 48], 4: [43, 46, 50, 49], 5: [48, 40, 43, 40]}
    for bar, ns in walk.items():
        s.line(bass, bar, [(i, p, .9, 92 if i % 2 == 0 else 84) for i, p in enumerate(ns)])
    s.line(bass, 6, [(0, 41, 3, 100)])
    for bar in range(6):                                                            # swung ride, hat on 2 and 4, a side-stick click
        s.line(drums, bar, [(0, 51, .3, 70), (1, 51, .3, 80), (1.5, 51, .2, 54), (2, 51, .3, 70), (3, 51, .3, 82), (3.5, 51, .2, 56),
                            (1, 44, .2, 64), (3, 44, .2, 66), (3, 37, .2, 76)])
    s.line(drums, 5, [(3, 38, .2, 92), (3.5, 38, .2, 100)])
    s.line(drums, 6, [(0, 49, 3, 96), (0, 36, .5, 96)])
    s.line(brass, 5, [(3, [52, 58, 64, 67], .35, 104), (3.5, [52, 58, 64, 67], .45, 112)])   # the taxi: honk honk
    s.line(brass, 6, [(0, [57, 62, 67, 72, 74], 2.5, 112)])
    s.p['decisions'] += ['outside_chord.bass: E is the walking bass\'s chromatic approach to the F of the next bar.']
    s.finish(
        'A late-afternoon jazz bar with chocolate-and-terracotta walls: billiard balls click, a cactus and a palette of inks '
        'sit on the shelf, the vibraphone\'s motor whirls like a hairdryer, a leaf circles in a whirlpool down the watermill '
        'race outside, and a taxi honks twice to say the ride is here.',
        [{'level': 'melody', 'what': 'the billiard break: one riff (A C D F) struck three times, the middle one bent to A-flat', 'where': 'bars 1-3'},
         {'level': 'harmony', 'what': 'chocolate warmth: F6, Bb7, F6, then D7-Gm7-C7 home to F6/9', 'where': 'bars 1-7'},
         {'level': 'form', 'what': 'the taxi: two brass honks that end the line and call the band home', 'where': 'bars 6-7'},
         {'level': 'sounds', 'what': 'the whirlpool: the closing vibraphone roll spinning up an F6/9 to high F', 'where': 'bar 7'}],
        {'identity': 'A swinging vibraphone riff on an upright bass and ride, answered by two taxi-honk brass stabs.',
         'high_point': {'section': 'taxi', 'means': 'the honks and the whole band landing on F6/9 with a crash'},
         'sections': [{'section': 'head', 'sounds': ['vibes', 'bass', 'drums'], 'leads': 'vibes'},
                      {'section': 'taxi', 'sounds': ['vibes', 'bass', 'drums', 'brass'], 'leads': 'vibes', 'answers': ['brass']}]},
        seed=72)


def kalimba():
    s = Piece('kalimba', 'Scarlet Hoodie Morning', 'game/town', 112, 6, tail=2)
    s.section('wake', 0, 4, 'The kalimba tune over a rocking kalimba accompaniment')
    s.section('pothole', 4, 2, 'The bump in the road, then the bright last chord on chimes')
    tune = s.track('kalimba', 'melody', 108, soundfont='vcsl_world', patch=(0, 108), level=-16, pan=0.1, reverb=-15, rng=(67, 93), saturate=0.35)
    acc = s.track('rocking', 'rhythm', 108, soundfont='vcsl_world', patch=(0, 108), level=-25, pan=-0.2, reverb=-16, rng=(43, 67), saturate=0.35)
    chimes = s.track('chimes', 'countermelody', 14, soundfont='vcsl_world', patch=(0, 14), level=-22, pan=0.2, reverb=-13, rng=(79, 98))
    perc = s.track('perc', 'drums', 0, soundfont='vcsl_world', patch=(128, 25), drums=True, level=-21, reverb=-18, rng=(35, 84))
    chords = [('G', [43, 50, 55, 50]), ('Em', [40 + 12, 47 + 12, 52 + 12, 47 + 12]), ('C', [48, 55, 60, 55]), ('D', [50, 57, 62, 57])]
    for bar, (sym, (r, f, o, f2)) in enumerate(chords):
        s.chords((bar + 1, 0, 'G6' if bar == 0 else sym))
        s.line(acc, bar, [(i * .5, [r, f, o, f2][i % 4], .5, 88 if i % 4 == 0 else 68) for i in range(8)])
    melody = {0: [(0, 74, .5), (.5, 79, .5), (1, 83, 1), (2, 81, .5), (2.5, 79, .5), (3, 76, 1)],
              1: [(0, 79, .5), (.5, 76, .5), (1, 74, 1), (2, 76, .5), (2.5, 79, .5), (3, 83, 1)],
              2: [(0, 84, 1), (1, 83, .5), (1.5, 81, .5), (2, 79, 1), (3, 76, 1)],
              3: [(0, 78, .5), (.5, 79, .5), (1, 81, 1.5), (2.5, 74, .5), (3, 78, 1)],
              4: [(0, 79, .5), (.5, 83, .5), (1, 86, 1)]}
    for bar, ns in melody.items():
        s.line(tune, bar, ns, vel=96 + bar * 2)
    for bar, p in enumerate([83, 79, 84, 81]):                                       # a chime clinks on each bar's first beat
        s.line(chimes, bar, [(0, p + 12 if p < 84 else p, 0.9, 80)])
    s.chords((5, 0, 'G'), (6, 0, 'G'))
    s.line(acc, 4, [(0, 43, .5, 88), (.5, 50, .5, 68), (1, 55, .5, 72), (1.5, 50, .5, 66), (3, 43, .8, 104)])   # stops: the pothole
    s.line(perc, 4, [(3, 78, .5, 104)])                                              # clank
    s.line(chimes, 5, [(0, [79, 83, 86], 3, 96), (.5, 91, 3, 92)])
    s.p['decisions'] += ['melody_durations:chimes: one chime clink a bar, equal on purpose.']
    s.line(tune, 5, [(i * .125, p, 3, 76 + i * 2) for i, p in enumerate([67, 71, 74, 79, 83, 86, 91])])
    s.line(acc, 5, [(0, [43, 55], 3, 100)])
    for bar in range(4):
        s.line(perc, bar, [(i * .5, 71, .2, 74 if i % 2 else 56) for i in range(8)] + [(0, 77, .4, 88), (2, 76, .4, 80)])
    s.line(perc, 4, [(i * .5, 71, .2, 74 if i % 2 else 56) for i in range(4)] + [(0, 77, .4, 88)])
    s.line(perc, 5, [(0, 80, 2, 96), (0, 77, .5, 96)])
    s.finish(
        'Bedtime is over: a kid in a scarlet hoodie, tassels on her mittens, wakes under a ceiling fan turning like a '
        'propeller, climbs the footstool while an earwig scurries off, clinks a spoon in her mug as the radiator clanks, '
        'and bikes off, bumping through a pothole.',
        [{'level': 'rhythm', 'what': 'the propeller: the accompaniment rocks root-fifth-octave-fifth in steady eighths', 'where': 'rocking, bars 1-4'},
         {'level': 'sounds', 'what': 'the clink: a hand chime on each bar\'s first beat; the clank: a brake drum', 'where': 'chimes; bar 5'},
         {'level': 'form', 'what': 'the pothole: everything stops mid-bar, a low G and a clank, then the bright last chord', 'where': 'bars 5-6'},
         {'level': 'harmony', 'what': 'scarlet morning: G major pentatonic tune over I-vi-IV-V', 'where': 'bars 1-4'}],
        {'identity': 'A kalimba tune over a rocking kalimba accompaniment, broken by one pothole and ended on chimes.',
         'high_point': {'section': 'pothole', 'means': 'after the sudden stop, a full G chord on chimes with a high G and a kalimba roll'},
         'sections': [{'section': 'wake', 'sounds': ['kalimba', 'rocking', 'chimes', 'perc'], 'leads': 'kalimba'},
                      {'section': 'pothole', 'sounds': ['kalimba', 'rocking', 'chimes', 'perc'], 'leads': 'kalimba'}]},
        overrides={'rocking': {'arch': 0}}, seed=82)


def house():
    s = Piece('house', 'Pier Bingo', 'electronic/house', 124, 6, tail=3, loud=True)
    s.section('pulley', 0, 2, 'The suitcase hoisted on the pulley: the drums open up under the piano')
    s.section('pier', 2, 3, 'Full groove, bingo-call piano, the gull squawks')
    s.section('end', 5, 1, 'Last stab')
    piano = s.track('piano', 'melody', 0, soundfont='vcsl', patch=(0, 0), level=-17, reverb=-17, rng=(34, 96))
    bass = s.track('bass', 'bass', 38, engine='surge', level=-21, reverb=None, surge={'preset': 'rubber_bass'}, rng=(31, 55),
                   duck={'by': 'drums', 'keys': [36], 'depth_db': 5, 'attack_ms': 2, 'hold_ms': 30, 'release_ms': 140},
                   filter_sweep={'type': 'lowpass', 'points': [[0, 300], [8, 12000]], 'resonance': .3})
    pad = s.track('pad', 'harmony', 89, engine='surge', level=-29, pan=.1, reverb=-14, surge={'preset': 'bright_pad'}, rng=(55, 79),
                  duck={'by': 'drums', 'keys': [36], 'depth_db': 6, 'attack_ms': 2, 'hold_ms': 30, 'release_ms': 160})
    drums = s.track('drums', 'drums', 0, engine='drum_synth', drums=True, level=-16, reverb=-24, kit={'style': '909'}, rng=(35, 51),
                    filter_sweep={'type': 'lowpass', 'points': [[0, 600], [8, 18000]], 'resonance': .2})
    prog = [('Bbmaj7', 46, [62, 65, 69, 72]), ('Gm9', 43, [62, 65, 69, 70]), ('Ebmaj9', 39, [63, 65, 67, 70]),
            ('F', 41, [60, 65, 69, 72]), ('Bbmaj7', 46, [62, 65, 69, 74])]
    for bar, (sym, root, ch) in enumerate(prog):
        s.chords((bar + 1, 0, sym))
        s.line(piano, bar, [(b, ch, .3, 104 if b in (0, 1.5) else 92) for b in (0, .75, 1.5, 2.5, 3.25)] + [(0, root - 12 + 12, .3, 96)])
        s.line(pad, bar, [(0, ch, 4, 70)])
        s.line(bass, bar, [(b + .5, root - 12 if root >= 43 else root, .4, 100) for b in range(4)])
        hats = [(b + .5, 42, .1, 84) for b in range(4)] if bar >= 1 else []
        s.line(drums, bar, [(b, 36, .3, 116) for b in range(4)] + [(1, 39, .2, 100), (3, 39, .2, 104)] + hats
               + ([(i * .25, 42, .05, 50) for i in range(16) if i % 2] if bar >= 2 else []))
    s.line(piano, 3, [(3.5, 91, .15, 96), (3.625, 93, .15, 100), (3.75, 94, .2, 108)])  # the gull
    s.line(drums, 1, [(3.75, 38, .1, 90)])
    s.chords((6, 0, 'Bb6/9'))
    s.line(piano, 5, [(0, [46, 58, 62, 67, 72, 77], 2.5, 112)])
    s.line(bass, 5, [(0, 34, 1.5, 104)])
    s.line(pad, 5, [(0, [62, 67, 72], 2, 70)])
    s.p['decisions'] += ['stiffness:piano: house piano stabs are struck as blocks on purpose.', 'vertical: the pad\'s ninth over the bass is the house colour.']
    s.line(drums, 5, [(0, 36, .4, 120), (0, 49, 2, 104)])
    s.finish(
        'Saturday on the seaside pier: bingo numbers called over a speaker, gulls squawking, a suitcase hoisted on a pulley '
        'wire to the boat while sails billow and jellyfish drift below. Scones and artichokes on the café table, and a DJ '
        'stitching records together, erasing the seams.',
        [{'level': 'form', 'what': 'the pulley: drums and bass open from a closed filter over the first two bars', 'where': 'bars 1-2'},
         {'level': 'rhythm', 'what': 'bingo calls: piano stabs on a 3-3-2-style call pattern', 'where': 'piano, bars 1-5'},
         {'level': 'melody', 'what': 'the gull: a quick high squawk figure on the piano', 'where': 'bar 4'},
         {'level': 'sounds', 'what': 'billowing sails: a bright pad pumping under the kick', 'where': 'pad'}],
        {'identity': 'House piano stabs over a 909 that opens up like a hoisted pulley.',
         'high_point': {'section': 'pier', 'means': 'the full groove with open filters and the gull figure'},
         'sections': [{'section': 'pulley', 'sounds': ['piano', 'bass', 'pad', 'drums'], 'leads': 'piano'},
                      {'section': 'pier', 'sounds': ['piano', 'bass', 'pad', 'drums'], 'leads': 'piano'}]},
        overrides={'drums': None, 'bass': None}, seed=91)


def rondo():
    s = Piece('rondo', 'Necklace Rondo', 'orchestral/classical-era', 132, 6, tail=3)
    s.section('theme', 0, 3, 'The necklace: a string of sixteenths over a nodding dotted bass')
    s.section('thorn', 3, 1, 'A thorn snags the thread: a chromatic cascade over an augmented sixth')
    s.section('gathered', 4, 2, 'The beads gathered up: dominant and the final cadence')
    rh = s.track('right', 'melody', 0, soundfont='vcsl', patch=(0, 0), level=-17, pan=.1, reverb=-16, rng=(64, 96))
    lh = s.track('left', 'bass', 0, soundfont='vcsl', patch=(0, 0), level=-21, pan=-.1, reverb=-16, rng=(33, 68))
    figs = {0: ([76, 73, 69, 73, 76, 81, 76, 73], [(2, 85, .75), (2.75, 83, .25), (3, 81, .5), (3.5, 76, .5)]),
            1: ([74, 71, 68, 71, 74, 80, 74, 71], [(2, 83, .75), (2.75, 81, .25), (3, 80, .5), (3.5, 76, .5)]),
            2: ([76, 73, 69, 73, 76, 81, 85, 88], [(2, 86, .75), (2.75, 85, .25), (3, 83, .5), (3.5, 81, .5)]),
            4: ([80, 83, 86, 88, 86, 83, 80, 83], [(2, 88, .5), (2.5, 86, .5), (3, 83, .5), (3.5, 80, .5)])}
    for bar, (beads, tail) in figs.items():
        s.line(rh, bar, [(i * .25, p, .25, 92 if i % 4 == 0 else 74) for i, p in enumerate(beads)] + [(b, p, d, 96) for b, p, d in tail])
    s.line(rh, 3, [(i * .25, 88 - i, .25, 100 - i * 2) for i in range(16)])          # the thorn: a scatter of beads
    s.line(rh, 5, [(0, [81, 85, 88, 93], 3.5, 112)])
    camel = lambda r: [(0, r, .75, 96), (.75, r + 7, .25, 70), (1, [r + 12, r + 16], .75, 84), (1.75, r + 7, .25, 70)]
    s.line(lh, 0, camel(45) + [(b + 2, p, d, v) for b, p, d, v in camel(45)])
    s.line(lh, 1, camel(40) + [(2, 40, .75, 96), (2.75, 47, .25, 70), (3, [50, 56], 1, 84)])
    s.line(lh, 2, camel(45) + [(2, 38, .75, 96), (2.75, 45, .25, 70), (3, [50, 54], 1, 84)])
    s.line(lh, 3, [(0, [41, 57, 63], 1.5, 104), (2, [41, 57, 63], 1, 100), (3, [40, 56, 62], 1, 104)])
    s.line(lh, 4, camel(40) + [(2, 40, .75, 100), (2.75, 47, .25, 74), (3, [50, 56, 59], 1, 92)])
    s.line(lh, 5, [(0, [33, 45, 52, 57, 61], 3.5, 110)])
    s.chords((1, 0, 'A'), (2, 0, 'E7'), (3, 0, 'A'), (3, 2, 'D'), (4, 0, 'F7'), (4, 3, 'E7'), (5, 0, 'E7'), (6, 0, 'A'))
    s.pedal(lh, [0, 4, 8, 10, 12, 15, 16, 20])
    s.pedal(rh, [])
    s.p['decisions'] += ['The thorn is a chromatic cascade on purpose: passing tones over the augmented sixth (written F7), not chord tones.',
                        'parallels: the cascade passes the left hand\'s octave once in a scale run; meant.']
    s.finish(
        'On a sunny sidewalk a jeweller welds the clasp of a glossy necklace, ivory beads like a tusk strung on suede, while '
        'soap bubbles trickle past from a stall and a camel at the fair nods by. A thorn snags the thread, the beads scatter '
        'like a claw scratch down the pavement, and the jeweller gathers them all back.',
        [{'level': 'melody', 'what': 'the necklace: a string of sixteenth-note beads opening each bar', 'where': 'right hand, bars 1-3, 5'},
         {'level': 'rhythm', 'what': 'the camel\'s nod: a dotted long-short bass', 'where': 'left hand'},
         {'level': 'harmony', 'what': 'the thorn: an augmented sixth on F under a chromatic scatter, resolving to E7', 'where': 'bar 4'},
         {'level': 'form', 'what': 'scatter and gather: the string breaks, then is gathered into the cadence', 'where': 'bars 4-6'}],
        {'identity': 'A classical-era piano rondo theme of running sixteenths, snagged once and resolved.',
         'high_point': {'section': 'thorn', 'means': 'the chromatic cascade from high E over the augmented sixth'},
         'sections': [{'section': 'theme', 'sounds': ['right', 'left'], 'leads': 'right'},
                      {'section': 'thorn', 'sounds': ['right', 'left'], 'leads': 'right'},
                      {'section': 'gathered', 'sounds': ['right', 'left'], 'leads': 'right'}]},
        seed=101)


PIECES = {f.__name__: f for f in (belltower, sunrise, steelpan, arcade, nightdrive, jig, vibes, kalimba, house, rondo)}

if __name__ == '__main__':
    for name in sys.argv[1:] or PIECES:
        PIECES[name]()
