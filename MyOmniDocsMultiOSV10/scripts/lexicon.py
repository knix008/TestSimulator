"""Builds the word lists of public/lexicon from their public sources (see public/lexicon/NOTICE.txt).

  python -I scripts/lexicon.py hanja  hanja.txt                         public/lexicon/hanja.txt.gz
  python -I scripts/lexicon.py en     WordNet-dict-folder                public/lexicon/thesaurus-en.txt.gz
  python -I scripts/lexicon.py ko     ko-extract.jsonl.gz Korean.jsonl wn-wikt-kor.tab  public/lexicon/thesaurus-ko.txt.gz

hanja:      reading TAB han[|meaning] TAB han[|meaning] …      (one line a reading)
thesaurus:  line 1: the groups' count n; n lines: kind|meaning TAB word TAB word …
            (a group is a set of words that mean the same; opposites: a line that starts with "!",
            word TAB its opposites)
"""
import gzip
import json
import re
import sys
from pathlib import Path


def write(path, lines):
    data = ('\n'.join(lines) + '\n').encode('utf8')
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, 'wb') as f, gzip.GzipFile(filename='', mode='wb', compresslevel=9, fileobj=f, mtime=0) as z:
        z.write(data)
    print(path, len(lines), 'lines', len(data), '->', Path(path).stat().st_size)


def hanja(src, out):
    rows = {}
    for line in open(src, encoding='utf8'):
        line = line.strip('\n')
        if not line or line.startswith('#'):
            continue
        reading, han, gloss = (line.split(':', 2) + ['', ''])[:3]
        if not reading or not han or reading == han:
            continue
        gloss = gloss.strip().replace('|', '/').replace('\t', ' ')
        rows.setdefault(reading, []).append(han + ('|' + gloss if gloss else ''))
    write(out, [k + '\t' + '\t'.join(v) for k, v in sorted(rows.items())])


def english(folder, out):
    folder = Path(folder)
    kinds = {'n': 'n', 'v': 'v', 'a': 'a', 's': 'a', 'r': 'r'}
    # How often each sense is used (the first words of a group are the usual ones).
    groups, offsets, against = [], {}, {}
    raw = {}
    for name in ('noun', 'verb', 'adj', 'adv'):
        for line in open(folder / f'data.{name}', encoding='latin-1'):
            if line.startswith('  '):
                continue
            data, _, gloss = line.partition('|')
            f = data.split()
            off, kind, n = f[0], kinds[f[2]], int(f[3], 16)
            words = [re.sub(r'\((?:a|p|ip)\)$', '', f[4 + 2 * i]).replace('_', ' ') for i in range(n)]
            p = 4 + 2 * n
            count = int(f[p])
            links = [f[p + 1 + 4 * i: p + 5 + 4 * i] for i in range(count)]
            raw[(kind, off)] = (words, gloss.split(';')[0].strip(), links)
    for (kind, off), (words, gloss, links) in raw.items():
        own = list(words)
        # An adjective's near neighbours mean much the same: they follow the group's own words.
        if kind == 'a':
            for sym, o, pos, _ in links:
                if sym == '&':
                    own += [w for w in raw[(kinds[pos], o)][0] if w not in own]
        for sym, o, pos, st in links:
            if sym == '!' and st != '0000':
                w = words[int(st[:2], 16) - 1]
                x = raw[(kinds[pos], o)][0][int(st[2:], 16) - 1]
                if x not in against.setdefault(w.lower(), []):
                    against[w.lower()].append(x)
        if len(own) > 1:
            groups.append(f'{kind}|{gloss[:90]}\t' + '\t'.join(own[:24]))
    write(out, [str(len(groups))] + groups + ['!' + w + '\t' + '\t'.join(a) for w, a in sorted(against.items())])


HANGUL = re.compile(r'^[가-힣][가-힣 ]*$')


def korean(extract, english_edition, tab, out):
    groups, seen, against = [], set(), {}

    def clean(word):
        word = re.sub(r'\([^)]*\)', '', word or '').strip()
        word = re.sub(r'\s+', ' ', word)
        return word if HANGUL.match(word) and len(word) <= 20 else ''

    def add(kind, gloss, words):
        words = list(dict.fromkeys(w for w in (clean(x) for x in words) if w))
        if len(words) < 2:
            return
        key = tuple(sorted(words))
        if key in seen:
            return
        seen.add(key)
        gloss = re.sub(r'[\t\n|]', ' ', gloss or '').strip()
        groups.append(f'{kind}|{gloss[:90]}\t' + '\t'.join(words[:24]))

    kinds = {'noun': 'n', 'verb': 'v', 'adj': 'a', 'adv': 'r', 'name': 'n'}
    for path, opener in ((extract, gzip.open), (english_edition, open)):
        for line in opener(path, 'rt', encoding='utf8'):
            e = json.loads(line)
            if e.get('lang_code') != 'ko' or not clean(e.get('word')):
                continue
            kind = kinds.get(e.get('pos', ''), 'n')
            word = clean(e['word'])
            senses = e.get('senses', [])
            first = ((senses[0].get('glosses') or ['']) if senses else [''])[0]
            add(kind, first, [word] + [s.get('word') for s in e.get('synonyms', [])])
            for s in senses:
                add(kind, (s.get('glosses') or [''])[0], [word] + [x.get('word') for x in s.get('synonyms', [])])
            for s in [e] + senses:
                for x in s.get('antonyms', []):
                    a = clean(x.get('word'))
                    if a and a != word:
                        for p, q in ((word, a), (a, word)):
                            if q not in against.setdefault(p, []):
                                against[p].append(q)
    sets = {}
    for line in open(tab, encoding='utf8'):
        f = line.rstrip('\n').split('\t')
        if len(f) == 3 and f[1].endswith('lemma'):
            sets.setdefault(f[0], []).append(f[2])
    for off, words in sets.items():
        add({'n': 'n', 'v': 'v', 'a': 'a', 's': 'a', 'r': 'r'}.get(off[-1], 'n'), '', words)
    write(out, [str(len(groups))] + groups + ['!' + w + '\t' + '\t'.join(a) for w, a in sorted(against.items())])


if __name__ == '__main__':
    {'hanja': hanja, 'en': english, 'ko': korean}[sys.argv[1]](*sys.argv[2:])
