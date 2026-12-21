"""Assemble the independent dictionary and kana curricula into level files."""

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ORDER = {"radical": 0, "kanji": 1, "vocabulary": 2, "kana_vocabulary": 3}


def main():
    subjects = json.loads((HERE / "enriched-kanji.json").read_text(encoding="utf-8"))
    subjects.extend(json.loads((HERE / "kana-additions.json").read_text(encoding="utf-8")))
    by_id = {subject["id"]: subject for subject in subjects}
    assert len(by_id) == len(subjects), "Duplicate subject ID"
    assert all(1 <= subject["level"] <= 60 for subject in subjects)
    assert all(by_id[part]["level"] <= subject["level"] for subject in subjects for part in subject["prerequisites"])
    subjects.sort(key=lambda subject: (subject["level"], ORDER[subject["type"]]))
    for index in range(12):
        group = [subject for subject in subjects if 5 * index < subject["level"] <= 5 * (index + 1)]
        output = HERE.parent / f"data-{index + 1:02}.json"
        output.write_text("[\n" + ",\n".join(json.dumps(subject, ensure_ascii=False, separators=(",", ":")) for subject in group) + "\n]\n", encoding="utf-8")
        print(output.name, len(group))


if __name__ == "__main__":
    main()
