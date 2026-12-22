# Kanji study

## Official curriculum import

Japanese Cram can download the exact WaniKani curriculum for an authenticated learner via the official API. Enter a [WaniKani personal API access token](https://www.wanikani.com/settings/personal_access_tokens) in the Kanji tab. A read-only token suffices. The app checks account entitlement before fetching the course, with levels 1–3 available to free accounts and levels 1–60 available to eligible paid accounts.

Course text, relationships, lesson ordering, accepted answers and official SRS intervals are privately stored in the device's browser IndexedDB. The token is used only during an import and is never saved, included in exports, or committed to the repository. Paid offline access is limited by the verified subscription period, with periodic revalidation for lifetime membership. Each account has its own locally saved study progress. The application does not submit study results to WaniKani's servers. Official pronunciation recordings play directly from their original sources and may require an internet connection.

Japanese Cram is an unofficial third-party client with an independent interface. See WaniKani's [API reference](https://docs.api.wanikani.com/20170710/#respecting-subscription-restrictions), [branding rules](https://docs.api.wanikani.com/20170710/#branding-rules), and [terms](https://www.wanikani.com/terms). Official subject content is available only through the authenticated course import. The independent dictionary curriculum described below remains available as a separate option.

## Independent curriculum

This independent section of Japanese Cram contains 60 levels, 241 visual components, all 2,136 jōyō kanji, 6,000 kanji-based vocabulary entries, and 60 kana-only vocabulary entries. It has its own browser-local progress, personal notes, review scheduling, and backup format.

The scheduling and progression rules follow the [WaniKani Knowledge Guide](https://knowledge.wanikani.com/wanikani/srs-stages/) and [published API reference](https://docs.api.wanikani.com/20170710/). The curriculum ordering, memory cues, answer handling, and interface are independently implemented. Audio uses the available Japanese speech-synthesis voice on the learner's device.

## Data attribution

The kanji, dictionary vocabulary, grammatical categories, and character components are derived from KANJIDIC2, JMdict (English), and KRADFILE. These resources are the property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/) and their contributors, and are used under the [EDRDG licence](https://www.edrdg.org/edrdg/licence.html), CC BY-SA 4.0. KRADFILE information and credits are available [here](https://www.edrdg.org/krad/kradinf.html). The adapted curriculum JSON is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

Japanese and English example sentences come from the JMdict example-sentence edition and the [Tatoeba project](https://tatoeba.org/en/). They are attributed to Tatoeba contributors under [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). Example records retain a source sentence ID and contributor information when available. Sentence translations and examples retain their respective source licenses.

## Rebuilding the data

The source archives were retrieved on December 21, 2026. To refresh the dictionary material, download the following current files from the official [EDRDG archive](https://www.edrdg.org/pub/Nihongo/) into `kanji/build/`.

- `kanjidic2.xml.gz`
- `JMdict_e.gz`
- `kradfile.gz`
- `JMdict_e_examp.gz`

Download the Japanese and English detailed sentence exports (`jpn_sentences_detailed.tsv.bz2` and `eng_sentences_detailed.tsv.bz2`) from the [Tatoeba downloads page](https://tatoeba.org/en/downloads) into the same directory for contributor attribution. Keep the source packages up to date, review changed assignments for curriculum continuity, and regenerate the distributed data with Python 3.

```sh
cd kanji/build
python expand_curriculum.py
python enrich_curriculum.py
python make_kana_additions.py
python assemble.py
```

The data source archives and intermediate files are regeneration inputs. The `data-01.json` through `data-12.json` files are the browser's runtime curriculum.

## Verification

Run the engine and application tests with Node.js.

```sh
node --test kanji/engine.test.mjs kanji/app.test.mjs kanji/official.test.mjs
```
