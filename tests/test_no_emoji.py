"""The UI uses line icons, never emoji. Fails if an emoji shows up in public/.

Allowed: the four card suits (plain text glyphs) and the eight player
reactions in the emote picker, which are player content, not UI chrome.
"""
import os
import re

PUBLIC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public')
TEXT_EXT = ('.js', '.css', '.html', '.svg', '.webmanifest', '.txt', '.xml')
SUITS = '♠♣♥♦'  # spade, club, heart, diamond
EMOJI = re.compile('[\U0001F000-\U0001FAFF☀-➿⬀-⯿️]')
REACTIONS = "['👍', '😂', '😮', '🎉', '😎', '😢', '🔥', '🤔']"


def find_emoji():
    hits = []
    for root, _, files in os.walk(PUBLIC):
        for name in files:
            if not name.endswith(TEXT_EXT):
                continue
            path = os.path.join(root, name)
            with open(path, encoding='utf-8') as f:
                for n, line in enumerate(f, 1):
                    line = line.replace(REACTIONS, '')
                    for ch in EMOJI.findall(line):
                        if ch not in SUITS:
                            hits.append(f'{os.path.relpath(path, PUBLIC)}:{n}: U+{ord(ch):04X} {ch}')
    return hits


def test_reaction_picker_still_has_its_eight_reactions():
    with open(os.path.join(PUBLIC, 'client.js'), encoding='utf-8') as f:
        assert f.read().count(REACTIONS) == 1


def test_no_emoji_in_ui():
    hits = find_emoji()
    assert not hits, 'Emoji found in public/:\n' + '\n'.join(hits)


if __name__ == '__main__':
    found = find_emoji()
    print('\n'.join(found) or 'No emoji found.')
    raise SystemExit(1 if found else 0)
