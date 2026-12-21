"""Attach matching JMdict grammatical information to the generated curriculum."""
from collections import Counter, defaultdict
import bz2
import gzip
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET

from expand_curriculum import hira, unique

DIR = Path(__file__).resolve().parent
SOURCE = DIR / "JMdict_e.gz"
EXAMPLES = DIR / "JMdict_e_examp.gz"
INPUT = DIR / "expanded-kanji.json"
OUTPUT = DIR / "enriched-kanji.json"
JAPANESE_DETAILS = DIR / "jpn_sentences_detailed.tsv.bz2"
ENGLISH_DETAILS = DIR / "eng_sentences_detailed.tsv.bz2"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"
KANJI = re.compile(r"[\u3400-\u9fff\U00020000-\U0002fa1f々]")


def concise_pos(value):
    labels = {
        "noun (common) (futsuumeishi)": "noun",
        "noun, used as a suffix": "noun suffix",
        "noun, used as a prefix": "noun prefix",
        "noun (temporal) (jisoumeishi)": "temporal noun",
        "noun or participle which takes the aux. verb suru": "suru noun/verb",
        "suru verb - included": "suru verb",
        "adjective (keiyoushi)": "i-adjective",
        "adjectival nouns or quasi-adjectives (keiyodoshi)": "na-adjective",
        "adverb (fukushi)": "adverb",
        "adverb taking the 'to' particle": "to-adverb",
        "pre-noun adjectival (rentaishi)": "adnominal adjective",
        "Ichidan verb": "ichidan verb",
        "prefix": "prefix",
        "suffix": "suffix",
        "expressions (phrases, clauses, etc.)": "expression",
        "auxiliary verb": "auxiliary verb",
        "auxiliary adjective": "auxiliary adjective",
        "interjection (kandoushi)": "interjection",
        "conjunction": "conjunction",
        "numeric": "number",
        "counter": "counter",
        "transitive verb": "transitive verb",
        "intransitive verb": "intransitive verb",
        "pronoun": "pronoun",
        "particle": "particle",
    }
    return labels.get(value, value)


def matching_senses(entry, subject):
    spelling = subject["character"]
    readings = set(subject["readings"])
    inherited = []
    for sense in entry.findall("sense"):
        explicit = [e.text for e in sense.findall("pos") if e.text]
        if explicit:
            inherited = explicit
        written = [e.text for e in sense.findall("stagk") if e.text]
        spoken = [hira(e.text) for e in sense.findall("stagr") if e.text]
        if written and spelling not in written:
            continue
        if spoken and not readings.intersection(spoken):
            continue
        glosses = [g.text.strip().lower() for g in sense.findall("gloss") if g.text and g.get("g_type") != "lit"]
        if not set(subject["meanings"]).intersection(glosses):
            continue
        yield sense, inherited


def matching_parts_of_speech(entry, subject):
    return unique(concise_pos(part) for _, inherited in matching_senses(entry, subject) for part in inherited)


def matching_example(entry, subject):
    candidates = []
    spelling = subject["character"]
    for sense, _ in matching_senses(entry, subject):
        for example in sense.findall("example"):
            source_id = example.findtext("ex_srce")
            surface = example.findtext("ex_text")
            if not source_id or not surface:
                continue
            sentences = {item.get(XML_LANG): item.text.strip() for item in example.findall("ex_sent") if item.text}
            japanese, english = sentences.get("jpn"), sentences.get("eng")
            if not japanese or not english or surface not in japanese:
                continue
            # Preserve exact spelling whenever available. Accept an indexed,
            # sense-matched inflected spelling only with identical kanji.
            if surface != spelling and KANJI.findall(surface) != KANJI.findall(spelling):
                continue
            if not KANJI.search(surface) or len(japanese) > 100 or len(english) > 200:
                continue
            score = (surface != spelling, len(japanese), len(english))
            candidates.append((score, source_id, japanese, english))
    if candidates:
        _, source_id, japanese, english = min(candidates)
        return {"exampleSentence": japanese, "exampleTranslation": english,
                "exampleSource": {"project": "Tatoeba", "sentenceId": source_id,
                                  "url": f"https://tatoeba.org/en/sentences/show/{source_id}",
                                  "license": "CC BY 2.0 FR"}}
    return None


def attach_sentence_authors(subjects):
    examples = [x for x in subjects if x.get("exampleSource")]
    if JAPANESE_DETAILS.exists():
        by_id = defaultdict(list)
        for subject in examples:
            by_id[subject["exampleSource"]["sentenceId"]].append(subject)
        with bz2.open(JAPANESE_DETAILS, "rt", encoding="utf-8") as source:
            for line in source:
                fields = line.rstrip("\n").split("\t")
                if len(fields) >= 4 and fields[0] in by_id:
                    for subject in by_id[fields[0]]:
                        if fields[2] == subject["exampleSentence"] and fields[3] and fields[3] != "\\N":
                            subject["exampleSource"]["japaneseAuthor"] = fields[3]
    if ENGLISH_DETAILS.exists():
        wanted = defaultdict(list)
        for subject in examples:
            wanted[subject["exampleTranslation"]].append(subject)
        # A matching English text alone is not enough to establish which
        # translation was linked. Use the English ID only when unique.
        found = defaultdict(list)
        with bz2.open(ENGLISH_DETAILS, "rt", encoding="utf-8") as source:
            for line in source:
                fields = line.rstrip("\n").split("\t")
                if len(fields) >= 4 and fields[2] in wanted:
                    found[fields[2]].append((fields[0], fields[3]))
        for text, candidates in found.items():
            if len(candidates) == 1:
                sentence_id, author = candidates[0]
                for subject in wanted[text]:
                    subject["exampleSource"]["englishSentenceId"] = sentence_id
                    if author and author != "\\N":
                        subject["exampleSource"]["englishAuthor"] = author
    print("Examples:", len(examples), "Japanese contributor", sum("japaneseAuthor" in x["exampleSource"] for x in examples),
          "English contributor", sum("englishAuthor" in x["exampleSource"] for x in examples))


def main():
    with INPUT.open(encoding="utf-8") as source:
        subjects = json.load(source)
    by_id = defaultdict(list)
    for subject in subjects:
        if subject["type"] == "vocabulary" and subject.get("sourceId"):
            by_id[subject["sourceId"]].append(subject)
    with gzip.open(SOURCE, "rb") as source:
        for _, entry in ET.iterparse(source, events=("end",)):
            if entry.tag != "entry":
                continue
            for subject in by_id.get(entry.findtext("ent_seq"), []):
                subject["partsOfSpeech"] = matching_parts_of_speech(entry, subject)
            entry.clear()
    if EXAMPLES.exists():
        with gzip.open(EXAMPLES, "rb") as source:
            for _, entry in ET.iterparse(source, events=("end",)):
                if entry.tag != "entry":
                    continue
                for subject in by_id.get(entry.findtext("ent_seq"), []):
                    example = matching_example(entry, subject)
                    if example:
                        subject.update(example)
                entry.clear()
        attach_sentence_authors(subjects)
    vocab = [x for x in subjects if x["type"] == "vocabulary"]
    print("Verified POS:", sum(bool(x.get("partsOfSpeech")) for x in vocab), "/", len(vocab))
    print(Counter(p for x in vocab for p in x.get("partsOfSpeech", [])).most_common(16))
    with OUTPUT.open("w", encoding="utf-8") as destination:
        json.dump(subjects, destination, ensure_ascii=False, separators=(",", ":"))
        destination.write("\n")


if __name__ == "__main__":
    main()
