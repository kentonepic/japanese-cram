import json
from pathlib import Path


rows = [
    (1, 'hai', 'はい', ['yes'], 'Imagine raising your hand to give an affirmative answer.'),
    (1, 'iie', 'いいえ', ['no'], 'Picture gently shaking your head as you draw out the opening いい sound.'),
    (2, 'kore', 'これ', ['this', 'this one'], 'Keep こ objects close to you; imagine saying this as you hold one.'),
    (2, 'sore', 'それ', ['that', 'that one'], 'Picture the object near the person you are talking to; the そ set points their way.'),
    (3, 'koko', 'ここ', ['here', 'this place'], 'Point to the spot under your own feet and say ここ.'),
    (3, 'soko', 'そこ', ['there', 'that place'], 'Point toward the spot next to a friend; そ marks the place near them.'),
    (4, 'ohayou', 'おはよう', ['good morning', 'morning'], 'Picture greeting someone just as you open the curtains in the morning.'),
    (4, 'arigatou', 'ありがとう', ['thank you', 'thanks'], 'Imagine thanking a friend who holds an umbrella over you in the rain.'),
    (5, 'konnichiwa', 'こんにちは', ['hello', 'good afternoon', 'good day'], 'Imagine greeting a neighbor under the midday sun. Remember that the final は sounds like wa.'),
    (5, 'konbanwa', 'こんばんは', ['good evening'], 'Picture greeting a neighbor after sunset; ばん recalls the evening.'),
    (6, 'sayounara', 'さようなら', ['goodbye', 'farewell'], 'Picture waving goodbye at a train station with a long separation ahead.'),
    (6, 'are', 'あれ', ['that over there', 'that', 'that one over there'], 'The あ set points far away from both people, perhaps at a distant tower.'),
    (7, 'dore', 'どれ', ['which', 'which one'], 'The ど question set asks which item to choose when three are laid out in front of you.'),
    (7, 'doko', 'どこ', ['where'], 'Imagine turning around with a map and asking about an unknown place. The ど set asks the question.'),
    (8, 'asoko', 'あそこ', ['over there', 'that place over there'], 'Point to the distant station, well away from both people.'),
    (8, 'itsu', 'いつ', ['when'], 'Picture a blank clock face and ask when an event will start.'),
    (9, 'mou', 'もう', ['already', 'now', 'anymore', 'no longer'], 'Imagine discovering the train has already gone. The same word with a negative can mean something no longer happens.'),
    (9, 'mada', 'まだ', ['still', 'yet', 'not yet'], 'Picture waiting beside an unfinished puzzle. It is still incomplete.'),
    (10, 'sugu', 'すぐ', ['immediately', 'right away', 'soon', 'nearby'], 'Imagine pressing an elevator button and the doors opening immediately.'),
    (10, 'basu', 'バス', ['bus'], 'The borrowed sound resembles bus. Picture the word on a city bus destination display.'),
    (11, 'pan', 'パン', ['bread'], 'Imagine a warm loaf coming out of a bakery pan.'),
    (11, 'koohii', 'コーヒー', ['coffee'], 'Picture sipping coffee in the morning; hold the long vowel sounds in コー and ヒー.'),
    (12, 'terebi', 'テレビ', ['television', 'tv'], 'The borrowed beginning resembles television; imagine テレビ printed on a remote control.'),
    (12, 'takushii', 'タクシー', ['taxi', 'cab'], 'The borrowed word sounds like taxi. Picture a taxi sign with a long final シー.'),
    (13, 'ringo', 'りんご', ['apple'], 'Picture an apple with a bell-like ring as you place it in a bowl.'),
    (13, 'hoteru', 'ホテル', ['hotel'], 'Imagine the name on the hotel reception desk; the borrowed sound resembles hotel.'),
    (16, 'chotto', 'ちょっと', ['a little', 'a bit', 'a moment', 'slightly'], 'Hold your fingers a tiny distance apart and make a short pause at the small っ.'),
    (16, 'totemo', 'とても', ['very', 'extremely', 'really'], 'Imagine turning a volume dial all the way up to make something very loud.'),
    (17, 'motto', 'もっと', ['more', 'even more'], 'Imagine a plate of your favorite food and hold it out for a little more.'),
    (17, 'yukkuri', 'ゆっくり', ['slowly', 'leisurely', 'unhurriedly'], 'Say the word slowly, making space around the small っ as you stroll.'),
    (18, 'takusan', 'たくさん', ['a lot', 'many', 'much', 'plenty'], 'Picture a grocery basket filled with a lot of fruit.'),
    (18, 'zenzen', 'ぜんぜん', ['not at all', 'completely', 'entirely'], 'Imagine checking a jar and finding it completely empty. With a negative, the word means not at all.'),
    (19, 'minna', 'みんな', ['everyone', 'everybody', 'all'], 'Picture an invitation where every friend in the group comes.'),
    (19, 'tabun', 'たぶん', ['probably', 'perhaps', 'maybe'], 'Look at a weather forecast with a high chance of rain and make a probable guess.'),
    (20, 'demo', 'でも', ['but', 'however', 'though', 'even'], 'Picture agreeing to go outside, but then noticing the rain.'),
    (20, 'dakara', 'だから', ['so', 'therefore', 'that is why', 'because of that'], 'Imagine the first sentence causing the next: it is raining, so take an umbrella.'),
    (21, 'soshite', 'そして', ['and', 'and then', 'then'], 'Imagine connecting two train carriages, the first event and then the next.'),
    (21, 'sorekara', 'それから', ['after that', 'then', 'and then'], 'Picture それ as that event on a calendar and から as the point after it.'),
    (22, 'naze', 'なぜ', ['why'], 'Imagine raising an eyebrow at an unexplained event and asking why.'),
    (22, 'moshi', 'もし', ['if', 'supposing'], 'Picture an unopened envelope labeled with a hypothetical situation: if it rains.'),
    (23, 'zehi', 'ぜひ', ['by all means', 'definitely', 'certainly'], 'Picture enthusiastically accepting an invitation and saying you definitely want to go.'),
    (23, 'chanto', 'ちゃんと', ['properly', 'correctly', 'neatly', 'reliably'], 'Imagine checking each item on a list to make sure everything is done properly.'),
    (24, 'dondon', 'どんどん', ['steadily', 'rapidly', 'more and more', 'one after another'], 'Hear repeated knocks as delivery boxes arrive one after another, faster and faster.'),
    (24, 'naruhodo', 'なるほど', ['i see', 'indeed', 'that makes sense'], 'Imagine a light turning on after a friend explains a confusing problem.'),
    (25, 'dandan', 'だんだん', ['gradually', 'little by little', 'step by step'], 'Imagine climbing a staircase, one small step at a time.'),
    (25, 'sorosoro', 'そろそろ', ['soon', 'about time', 'any time now'], 'Glance at the clock and reach for your coat; it is about time to leave.'),
    (26, 'daitai', 'だいたい', ['approximately', 'roughly', 'generally', 'mostly'], 'Picture estimating a price without checking the exact amount.'),
    (26, 'shibaraku', 'しばらく', ['for a while', 'a while', 'for some time'], 'Imagine settling into a park bench knowing you will be there for a while.'),
    (32, 'ukkari', 'うっかり', ['carelessly', 'inadvertently', 'accidentally'], 'Picture stepping outside and suddenly realizing you accidentally left your keys indoors.'),
    (32, 'yappari', 'やっぱり', ['as expected', 'after all', 'just as i thought'], 'Imagine finally checking the answer and finding exactly what you expected.'),
    (35, 'gussuri', 'ぐっすり', ['soundly', 'deeply', 'fast asleep'], 'Picture a sleeping cat that does not stir even when the alarm rings.'),
    (35, 'wakuwaku', 'わくわく', ['excited', 'thrilled', 'eagerly', 'excitedly'], 'Hear a happy heartbeat quicken twice as you anticipate an exciting trip.'),
    (40, 'pittari', 'ぴったり', ['exactly', 'perfectly', 'snugly', 'a perfect fit'], 'Picture two puzzle pieces snapping together with no gap.'),
    (40, 'barabara', 'ばらばら', ['scattered', 'separate', 'in pieces', 'all apart'], 'Imagine a handful of beads spilling and scattering across the floor.'),
    (50, 'moshikashite', 'もしかして', ['perhaps', 'possibly', 'could it be', 'maybe'], 'Build on もし, and imagine a detective suddenly considering a surprising possibility.'),
    (50, 'nantonaku', 'なんとなく', ['somehow', 'for no particular reason', 'vaguely'], 'Imagine choosing one of two identical paths without being able to explain why.'),
    (55, 'sekkaku', 'せっかく', ['going to the trouble', 'taking the trouble', 'a rare opportunity', 'after all the effort'], 'Picture a friend who has gone to great trouble to bake a cake; you want to appreciate the effort.'),
    (55, 'sasuga', 'さすが', ['as expected', 'as one would expect', 'impressive', 'truly'], 'Imagine an experienced chef producing an excellent dish, just as you would expect. You are impressed.'),
    (60, 'iyoiyo', 'いよいよ', ['finally', 'at last', 'now at last', 'more and more'], 'Imagine standing at the starting line on the day of a long-awaited event.'),
    (60, 'mushiro', 'むしろ', ['rather', 'instead', 'if anything'], 'Picture a discussion in which you put aside the first suggestion and favor the alternative instead.'),
]

items = [
    {'id': f'kv-{key}', 'type': 'kana_vocabulary', 'level': level,
     'character': character, 'meanings': meanings, 'readings': [],
     'prerequisites': [], 'meaningMnemonic': cue}
    for level, key, character, meanings, cue in rows
]

assert len(items) == 60
assert len({item['id'] for item in items}) == len(items)
assert len({item['character'] for item in items}) == len(items)
for item in items:
    assert 1 <= item['level'] <= 60
    assert all('\u3040' <= ch <= '\u30ff' for ch in item['character'])
    assert item['meanings'] and all(meaning.strip() == meaning for meaning in item['meanings'])
    assert len(set(item['meanings'])) == len(item['meanings'])
    assert item['meaningMnemonic'] and not item['readings'] and not item['prerequisites']

path = Path(__file__).with_name('kana-additions.json')
path.write_text(json.dumps(items, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
assert len(json.loads(path.read_text(encoding='utf-8'))) == 60
print(f'Wrote and validated 60 independent kana-only vocabulary items: {path}')
