"""Build an independent 60-level Japanese reading curriculum from EDRDG data.

Inputs are the official, regularly published KANJIDIC2, JMdict (English),
and KRADFILE archives.  This program does not use WaniKani content.
Dictionary-derived data: CC BY-SA 4.0, EDRDG / Jim Breen and contributors.
KRADFILE: Michael Raine, Jim Breen and EDRDG, CC BY-SA 4.0.
See https://www.edrdg.org/edrdg/licence.html and https://www.edrdg.org/krad/kradinf.html.
"""

import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import gzip
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET


JOYO_GRADES = {1, 2, 3, 4, 5, 6, 8}
LEVEL_COUNT = 60
TARGET_WORDS = 6000

# Standard KRADFILE uses existing JIS characters as stand-ins for several
# component shapes. Use the real glyph in the study data.
SHAPES = {
    "个": "𠆢", "乞": "𠂉", "刈": "刂", "初": "衤", "化": "亻",
    "尚": "⺌", "忙": "忄", "扎": "扌", "杰": "灬", "汁": "氵",
    "犯": "犭", "疔": "疒", "礼": "礻", "禹": "禸", "老": "⺹",
    "艾": "艹", "買": "罒", "込": "辶", "邦": "⻏", "阡": "⻖",
    "｜": "丨", "ノ": "丿",
}

LABELS = {
    "一": "horizontal line", "丨": "vertical line", "丶": "dot",
    "丿": "leftward stroke", "乙": "bent hook", "亅": "vertical hook",
    "二": "two lines", "亠": "lid", "儿": "legs", "冂": "open-bottom box",
    "冖": "cover", "冫": "ice", "几": "low table", "凵": "open-top box",
    "刂": "standing blade", "勹": "wrapping hook", "匕": "spoon",
    "匚": "open-sided box", "卜": "divination", "卩": "seal", "厂": "cliff",
    "厶": "small triangle", "又": "again", "囗": "enclosure", "夂": "winter step",
    "宀": "roof", "尢": "bent legs", "尸": "corpse", "屮": "sprout",
    "巛": "winding river", "巾": "cloth", "并": "joining strokes",
    "幺": "short thread", "广": "shelter", "廴": "long stride", "廾": "two hands",
    "弋": "stake", "彑": "animal snout", "彡": "three slashes", "彳": "step",
    "忄": "side heart", "戈": "spear", "扌": "side hand", "攵": "strike",
    "斤": "axe", "歹": "bone", "殳": "weapon", "毋": "crossed mother",
    "气": "steam", "氵": "water drops", "灬": "fire dots", "爻": "crossed strokes",
    "爿": "split wood", "犭": "side dog", "疋": "foot shape", "疒": "sickness",
    "癶": "two footsteps", "礻": "altar", "禸": "footprint", "禾": "grain stalk",
    "罒": "net", "而": "beard shape", "耒": "plow", "聿": "writing brush",
    "舛": "opposed steps", "艮": "stopping shape", "艹": "grass crown",
    "虍": "tiger crown", "衤": "clothing side", "豕": "pig", "豸": "clawed animal",
    "酉": "wine jar", "釆": "separate", "辶": "road", "⻏": "right-hand town",
    "⻖": "left-hand hill", "隶": "grasping hand", "隹": "short-tailed bird",
    "韋": "leather", "頁": "head shape", "髟": "long hair", "鬯": "ceremonial vessel",
    "鬲": "tripod", "𠆢": "person roof", "𠂉": "slanted cap", "亻": "side person",
    "⺌": "small rays", "⺹": "old-person crown", "ハ": "outward legs",
    "マ": "angled hook", "ユ": "stepped bar", "ヨ": "three-sided comb",
    "王": "king", "士": "samurai", "水": "water", "食": "food", "工": "craft",
    "人": "person", "口": "mouth", "心": "heart", "日": "sun", "月": "moon",
    "木": "tree", "白": "white", "子": "child", "目": "eye", "田": "rice field",
    "自": "self", "手": "hand", "火": "fire", "金": "gold", "貝": "shell",
    "米": "rice", "糸": "thread", "行": "go", "言": "words", "車": "vehicle",
    "了": "hooked stroke", "土": "earth", "小": "small", "大": "large",
}

# Short, original visual mnemonics for introductory shapes and common kanji.
# For the remainder the generator creates explicit visual recall cues.
STORIES = {
    "一": "Count one long line drawn across a blank page.",
    "二": "Stack two shelves, one high and one low. Exactly two shelves.",
    "三": "See three rails on a fence: top, middle and bottom.",
    "人": "See the two legs of a person taking a long step.",
    "大": "A person throws both arms wide to show how large something is.",
    "天": "A large person lifts their arms to the sky above their head.",
    "木": "A trunk rises from roots and branches spread to its sides. It's a tree.",
    "林": "Two trees stand side by side, forming a little grove.",
    "森": "Three trees crowd together, making a deep forest.",
    "休": "A tired person leans against a tree to rest in the shade.",
    "明": "Picture the sun and moon both shining. Everything looks bright.",
    "日": "A bright sun hangs inside a square window.",
    "月": "See the curve of a crescent moon with two fine stripes across it.",
    "口": "A square opening is a cartoon mouth calling you.",
    "目": "Picture a tall eye with its two inner lines like folded eyelids.",
    "山": "Three peaks rise on one mountain ridge, with the tallest in the center.",
    "川": "Three streams flow straight down the riverbed.",
    "上": "A short marker stands above a long ground line: above.",
    "下": "The short marker drops beneath a long ground line: below.",
    "中": "A vertical line runs directly through the center of a box.",
    "田": "A square rice field is divided into four neat patches.",
    "水": "Water runs down a central stream and splashes off to the sides.",
    "火": "A tall flame throws smaller sparks out on either side.",
    "小": "A tiny object sits between two short marks that point at it.",
    "白": "A ray lights the window until it turns brilliant white.",
    "雨": "Raindrops fall from under a roof-like cloud.",
    "土": "A cross sticks up from a flat patch of earth.",
    "力": "See an arm bent at the elbow and flexing with strength.",
    "女": "Picture a figure seated with her arms folded: a woman.",
    "子": "Picture a small child stretching their arms out for a hug.",
    "好": "A woman and child enjoy their favorite game together. They like it.",
    "男": "Picture a man using strength to work in a rice field.",
    "本": "A tree has a little mark at its base. Remember its root, the origin, and paper for a book.",
    "入": "Two lines close together like the path as you enter a doorway.",
    "出": "Picture one shape climbing out above another: go out.",
    "手": "See the open fingers and the central line of a hand.",
    "足": "A foot steps out beneath the upper box, ready to walk.",
    "耳": "See the tall outside edge and folds inside an ear.",
    "王": "Three royal shelves are held by one central pillar: the king's throne.",
    "言": "Several spoken lines rise from a mouth. Remember words and speech.",
    "生": "A young shoot grows up through a layer of soil: life begins.",
    "石": "Look beneath the cliff and imagine a single stone resting there.",
    "車": "See a wheeled vehicle from above: an axle crosses its rectangular body.",
    "門": "Two swinging panels stand side by side as a gate.",
    "見": "An eye has legs to run closer so it can see.",
    "聞": "An ear listens carefully through an opening in a gate.",
    "花": "Grass grows above a changing shape. Imagine the plant changing into a flower.",
    "海": "Water drops spread out farther than you can see: the ocean.",
    "雪": "Drops fall from the rain cloud onto the comb-shaped marks as snow.",
    "音": "A note rises above the sun-like box; imagine music filling the room.",
    "書": "Picture a writing brush making marks on the page below it.",
    "食": "A cover lifts and reveals a meal, ready to eat.",
    "飲": "Picture food beside an open, yawning mouth taking a drink.",
    "金": "Shining metal flakes gather under a roof: gold.",
    "学": "A child under the schoolhouse roof sits down to learn.",
    "空": "Look into a hole high above the craft shape. It is open and empty like the sky.",
    "国": "An enclosure protects the king's treasure: a country within its borders.",
}

VOICE = str.maketrans("かきくけこさしすせそたちつてとはひふへほ", "がぎぐげござじずぜぞだぢづでどばびぶべぼ")
KANA_RE = re.compile(r"^[ぁ-ゖァ-ヺー]+$")


def unique(seq):
    return list(dict.fromkeys(seq))


def hira(value):
    return "".join(chr(ord(c) - 96) if "ァ" <= c <= "ヶ" else c for c in value)


def bare(value):
    return hira(value).replace(".", "").replace("-", "")


def number(element, path, default):
    value = element.findtext(path)
    return int(value) if value else default


def load_kanji(path):
    with gzip.open(path, "rb") as source:
        root = ET.parse(source).getroot()
    dictionary = {}
    for item in root.findall("character"):
        character = item.findtext("literal")
        meanings = unique(m.text.strip().lower() for m in item.findall("reading_meaning/rmgroup/meaning")
                          if m.text and not m.get("m_lang"))
        ons = unique(hira(r.text) for r in item.findall("reading_meaning/rmgroup/reading")
                     if r.text and r.get("r_type") == "ja_on")
        kuns = unique(hira(r.text) for r in item.findall("reading_meaning/rmgroup/reading")
                      if r.text and r.get("r_type") == "ja_kun")
        dictionary[character] = {
            "meanings": meanings,
            "on": ons,
            "kun": kuns,
            "strokes": number(item, "misc/stroke_count", 30),
            "grade": number(item, "misc/grade", 99),
            "freq": number(item, "misc/freq", 9999),
        }
    return dictionary


def load_parts(path):
    parts = {}
    with gzip.open(path, "rt", encoding="euc_jp") as source:
        for line in source:
            if line.startswith("#") or ":" not in line:
                continue
            character, values = line.strip().split(":", 1)
            parts[character.strip()] = unique(SHAPES.get(p, p) for p in values.split())
    # These four approved jōyō forms are absent in the older JIS-208 file.
    # Include only visually unambiguous components of the actual forms.
    parts.update({"剝": ["刂"], "塡": ["土", "目"], "頰": ["大", "人", "頁"], "𠮟": ["口"]})
    return parts


def display_meanings(meanings):
    ordinary = [m for m in meanings if "radical (" not in m and "radical variant (" not in m]
    return (ordinary or meanings)[:5]


def component_label(character, dictionary):
    if character in LABELS:
        return LABELS[character]
    data = dictionary.get(character, {})
    names = display_meanings(data.get("meanings", []))
    return names[0] if names else f"shape {character}"


def rank_kanji(character, data):
    # The grade supplies a progressive curriculum. Character frequency and
    # visual complexity determine the order within each grade.
    return (data["grade"], data["strokes"] * 90 + data["freq"], data["strokes"], character)


def priority(codes):
    nf = [int(code[2:]) for code in codes if re.fullmatch(r"nf[0-9]{2}", code)]
    if nf:
        return min(nf)
    if any(code in codes for code in ("news1", "ichi1", "gai1", "spec1")):
        return 49
    if any(code in codes for code in ("news2", "ichi2", "gai2", "spec2")):
        return 50
    return 100


def required_kanji(spelling, joyo):
    sequence = []
    previous = None
    for character in spelling:
        if character in joyo:
            sequence.append(character)
            previous = character
        elif character == "々" and previous:
            sequence.append(previous)
        elif KANA_RE.fullmatch(character):
            continue
        else:
            return None
    return sequence if sequence else None


def get_glosses(entry, spelling, reading):
    meanings = []
    for sense in entry.findall("sense"):
        restrictions = [x.text for x in sense.findall("stagk")]
        readings = [x.text for x in sense.findall("stagr")]
        if restrictions and spelling not in restrictions:
            continue
        if readings and reading not in readings:
            continue
        gloss = [g.text.strip().lower() for g in sense.findall("gloss")
                 if g.text and g.get("{http://www.w3.org/XML/1998/namespace}lang", "eng") == "eng" and g.get("g_type") != "lit"]
        if gloss:
            meanings.extend(gloss)
        if len(meanings) >= 7:
            break
    return unique(meanings)[:5]


def load_vocabulary(path, joyo, levels):
    results = {}
    with gzip.open(path, "rb") as source:
        for _, entry in ET.iterparse(source, events=("end",)):
            if entry.tag != "entry":
                continue
            source_id = entry.findtext("ent_seq")
            for index, writing in enumerate(entry.findall("k_ele")):
                spelling = writing.findtext("keb")
                if not spelling or len(spelling) > 9:
                    continue
                sequence = required_kanji(spelling, joyo)
                if not sequence:
                    continue
                written_codes = {e.text for e in writing.findall("ke_pri")}
                for reading_index, relem in enumerate(entry.findall("r_ele")):
                    reading = relem.findtext("reb")
                    if not reading or not KANA_RE.fullmatch(reading) or relem.find("re_nokanji") is not None:
                        continue
                    restrictions = [e.text for e in relem.findall("re_restr")]
                    if restrictions and spelling not in restrictions:
                        continue
                    rank = (priority(written_codes | {e.text for e in relem.findall("re_pri")}), index, reading_index,
                            len(spelling), int(source_id))
                    if spelling in results and results[spelling]["rank"] <= rank:
                        continue
                    meanings = get_glosses(entry, spelling, reading)
                    if not meanings:
                        continue
                    results[spelling] = {"source_id": source_id, "character": spelling, "readings": [hira(reading)],
                                         "meanings": meanings, "sequence": sequence, "rank": rank,
                                         "level": max(levels[c] for c in sequence)}
            entry.clear()
    return sorted(results.values(), key=lambda word: word["rank"])


def variants(reading):
    yield reading, ""
    first = reading[0].translate(VOICE)
    if first != reading[0]:
        yield first + reading[1:], "voiced"
    if reading.endswith(("く", "き", "つ", "ち")) and len(reading) > 1:
        yield reading[:-1] + "っ", "contracted"


def align_word(word, kanji):
    """Return word segments when a dictionary-supported alignment exists."""
    spelling = word["character"]
    pronunciation = word["readings"][0]
    letters = []
    previous = None
    for character in spelling:
        if character == "々":
            letters.append(previous)
        else:
            letters.append(character)
            if character in kanji:
                previous = character

    @lru_cache(None)
    def visit(index, offset):
        if index == len(letters):
            return () if offset == len(pronunciation) else None
        character = letters[index]
        if character not in kanji:
            literal = hira(character)
            if pronunciation.startswith(literal, offset):
                return visit(index + 1, offset + len(literal))
            return None
        data = kanji[character]
        readings = [(r, "on") for r in data["on"]] + [(r, "kun") for r in data["kun"]]
        options = []
        for raw, kind in readings:
            stem = bare(raw.split(".")[0])
            for surface, change in variants(stem) if stem else []:
                if change == "voiced" and index == 0:
                    continue
                options.append((surface, stem, kind, change, bare(raw)))
            if kind == "kun" and "." in raw:
                full = bare(raw)
                # Some single-kanji spellings really use the complete reading.
                if len(letters) == 1 and full != stem:
                    options.append((full, full, kind, "", full))
        options.sort(key=lambda x: (bool(x[3]), -len(x[0])))
        for surface, stem, kind, change, full in options:
            if not pronunciation.startswith(surface, offset):
                continue
            tail = visit(index+1, offset+len(surface))
            if tail is not None:
                return ((character, surface, stem, kind, change, full),) + tail
        return None

    return visit(0, 0)


def radical_id(character):
    return "r-" + format(ord(character), "x")


def kanji_id(character):
    return "k-" + format(ord(character), "x")


def vocabulary_id(word):
    codepoints = "-".join(format(ord(c), "x") for c in word["character"])
    return f"v-{word['source_id']}-{codepoints}"


def select_words(words, joyo):
    selected = {}
    # Ensure broad character coverage first, favoring common reading anchors.
    best = {}
    for word in words:
        for c in word["sequence"]:
            best.setdefault(c, word)
    for character in joyo:
        word = best.get(character)
        if word:
            selected[word["character"]] = word
    by_level = defaultdict(list)
    for word in words:
        by_level[word["level"]].append(word)
    counts = Counter(word["level"] for word in selected.values())
    # Reserve vocabulary practice in later levels. Stop at the available words.
    for level in range(1, LEVEL_COUNT+1):
        for word in by_level[level]:
            if counts[level] >= 75:
                break
            if word["character"] not in selected:
                selected[word["character"]] = word
                counts[level] += 1
    for word in words:
        if len(selected) >= TARGET_WORDS:
            break
        selected.setdefault(word["character"], word)
    return sorted(selected.values(), key=lambda word: (word["level"], word["rank"]))


def create_curriculum(dictionary, parts, words_path):
    joyo = sorted([c for c, data in dictionary.items() if data["grade"] in JOYO_GRADES],
                  key=lambda c: rank_kanji(c, dictionary[c]))
    assert len(joyo) == 2136, f"Unexpected jōyō count: {len(joyo)}"
    levels = {c: index * LEVEL_COUNT // len(joyo) + 1 for index, c in enumerate(joyo)}
    radical_levels = {}
    for c in joyo:
        if not parts.get(c):
            parts[c] = [c]
        for p in parts[c]:
            radical_levels.setdefault(p, levels[c])
    radicals = []
    for p, level in radical_levels.items():
        label = component_label(p, dictionary)
        radicals.append({"id": radical_id(p), "type": "radical", "level": level, "character": p,
                         "meanings": [label], "readings": [], "prerequisites": [],
                         "meaningMnemonic": f"Trace the outline of {p} and call this shape '{label}'. Look for this exact shape inside later kanji."})

    words = load_vocabulary(words_path, set(joyo), levels)
    selected = select_words(words, joyo)
    print(f"Eligible written words: {len(words)}. Selected: {len(selected)}.")
    print(f"Selected with JMdict priority markings: {sum(w['rank'][0] < 100 for w in selected)}.")
    anchors = defaultdict(dict)
    anchor_counts = defaultdict(Counter)
    for word in selected:
        word["alignment"] = align_word(word, dictionary)
        for c, surface, stem, kind, change, full in word["alignment"] or []:
            key = (stem, kind)
            anchor_counts[c][key] += 1
            existing = anchors[c].get(key)
            # Prefer a sound anchor with fewer unknown characters when a learner
            # first encounters this kanji. Frequency resolves ties.
            score = (bool(change), word["level"]-levels[c], word["rank"])
            if existing is None or score < (bool(existing[1]), existing[0]["level"]-levels[c], existing[0]["rank"]):
                anchors[c][key] = (word, change, surface, full)
    kanji = []
    for c in joyo:
        data = dictionary[c]
        meanings = display_meanings(data["meanings"])
        if not meanings:
            raise ValueError(f"No meaning for {c}")
        reading_pairs = unique([(bare(r), "on") for r in data["on"]] +
                               [(bare(r.split(".")[0]), "kun") for r in data["kun"]])
        reading_pairs = [(r, kind) for r, kind in reading_pairs if r]
        if not reading_pairs:
            raise ValueError(f"No Japanese reading for {c}")
        pair = max(reading_pairs, key=lambda pair: (anchor_counts[c][pair], pair[1] == "on", -reading_pairs.index(pair)))
        primary, kind = pair
        alternative = unique([r for r, _ in reading_pairs if r != primary] +
                             [bare(r) for r in data["kun"] if bare(r) != primary])
        component_text = ", ".join(f"{p} ({component_label(p, dictionary)})" for p in parts[c])
        mm = STORIES.get(c)
        if mm is None:
            # A shape-based retrieval path. KRADFILE lists visual elements,
            # sometimes overlapping, not historical etymologies.
            mm = f"Find the visual clues {component_text} in {c}. Picture those shapes illuminated on a sign marked '{meanings[0]}'; recall that meaning when the same outlines appear together."
        anchor = anchors[c].get(pair)
        if anchor:
            word, change, surface, full = anchor
            if change == "voiced":
                detail = f"The sound becomes {surface} in that word by voicing the first syllable."
            elif change == "contracted":
                detail = f"The sound becomes {surface} in that word, ending in small っ."
            else:
                detail = f"Listen for {surface} in its full reading."
            if kind == "kun" and full != primary:
                detail += f" The dictionary kun-reading is {full}; {primary} is the kanji's reading stem."
            rm = f"Use {word['character']} ({word['readings'][0]}, {word['meanings'][0]}) as your sound anchor for {primary}. {detail}"
        else:
            rm = f"Say {primary} aloud while tracing {c} once. Recall the {kind}-yomi cue {primary} from the shape before checking it."
        kanji.append({"id": kanji_id(c), "type": "kanji", "level": levels[c], "character": c,
                      "meanings": meanings, "readings": [primary], "readingType": kind,
                      "otherReadings": alternative, "prerequisites": [radical_id(p) for p in parts[c]],
                      "meaningMnemonic": mm, "readingMnemonic": rm})

    kanji_map = {k["character"]: k for k in kanji}
    vocabulary = []
    aligned_count = 0
    for word in selected:
        seq = unique(word["sequence"])
        components = ", ".join(f"{c} ({kanji_map[c]['meanings'][0]})" for c in seq)
        if len(seq) == 1 and word["character"] == seq[0]:
            mm = f"Recognize {seq[0]} and picture its use as the actual word for '{word['meanings'][0]}'."
        else:
            mm = f"Find {components} in the written word. Use those familiar shapes as a cue for the whole expression '{word['meanings'][0]}'."
        if word["alignment"]:
            aligned_count += 1
            portions = []
            for c, surface, stem, kind, change, full in word["alignment"]:
                if change == "voiced":
                    portions.append(f"{c} is {surface} here (voiced from {stem})")
                elif change == "contracted":
                    portions.append(f"{c} is {surface} here (shortened from {stem})")
                else:
                    portions.append(f"{c} is {surface} here")
            rm = f"Say {word['readings'][0]} as one word. " + "; ".join(portions) + "."
        else:
            rm = f"Associate this entire spelling with its dictionary pronunciation, {word['readings'][0]}. Say the whole word before checking the reading."
        vocabulary.append({"id": vocabulary_id(word), "type": "vocabulary", "level": word["level"],
                           "character": word["character"], "meanings": word["meanings"],
                           "readings": word["readings"], "prerequisites": [kanji_id(c) for c in seq],
                           "meaningMnemonic": mm, "readingMnemonic": rm, "sourceId": word["source_id"]})
    print(f"Vocabulary with dictionary-supported reading alignment: {aligned_count}/{len(vocabulary)}.")
    subjects = radicals + kanji + vocabulary
    type_order = {"radical": 0, "kanji": 1, "vocabulary": 2}
    return sorted(subjects, key=lambda item: (item["level"], type_order[item["type"]]))


def validate(subjects):
    lookup = {x["id"]: x for x in subjects}
    assert len(lookup) == len(subjects)
    for subject in subjects:
        assert 1 <= subject["level"] <= LEVEL_COUNT
        assert all(lookup[p]["level"] <= subject["level"] for p in subject["prerequisites"])
        assert subject["meanings"] and subject["meaningMnemonic"]
        if subject["type"] != "radical":
            assert subject["readings"] and subject["readingMnemonic"]
            assert all(KANA_RE.fullmatch(r) for r in subject["readings"])
        if subject["type"] == "kanji":
            assert all(lookup[p]["type"] == "radical" for p in subject["prerequisites"])
        if subject["type"] == "vocabulary":
            assert all(lookup[p]["type"] == "kanji" for p in subject["prerequisites"])
    print(Counter(x["type"] for x in subjects))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    directory = Path(__file__).resolve().parent
    parser.add_argument("--kanji", type=Path, default=directory / "kanjidic2.xml.gz")
    parser.add_argument("--words", type=Path, default=directory / "JMdict_e.gz")
    parser.add_argument("--parts", type=Path, default=directory / "kradfile.gz")
    parser.add_argument("--output", type=Path, default=directory / "expanded-kanji.json")
    arguments = parser.parse_args()
    subjects = create_curriculum(load_kanji(arguments.kanji), load_parts(arguments.parts), arguments.words)
    validate(subjects)
    with arguments.output.open("w", encoding="utf-8") as destination:
        json.dump(subjects, destination, ensure_ascii=False, separators=(",", ":"))
        destination.write("\n")


if __name__ == "__main__":
    main()
