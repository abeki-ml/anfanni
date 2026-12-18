"""Turning text into "meaning numbers" (embeddings) for matching learners to opportunities.

An embedding is a list of numbers that stands for a piece of text. Texts about the
same thing get similar lists, so we can tell how well a learner's profile fits an
opportunity by comparing lists (this is called cosine similarity: 1.0 = same direction,
0 = unrelated). The AI chats no longer search lesson text this way: the tutor is given
the lesson's notes directly (AGENT_BRIEF.md Section 12).

IMPORTANT, honest note: the brief suggests a small AI model (all-MiniLM-L6-v2). That
needs a ~100 MB download and a big library, which is risky on a hackathon laptop. So
this file uses a lighter "hashed bag of words" embedding: each word (and word pair)
is mapped to one of 384 slots. It needs no download, always works offline, gives the
same answer every time (easy to test) and is good at matching shared keywords. It is
NOT as good as a real model at matching different words with the same meaning
("funding" vs "grant"). Everything else in the app only calls `embed()`, so swapping in
a real model later means changing this one file. The vectors are 384 numbers, exactly
what the database columns expect.
"""

import hashlib
import math
import re

DIMENSIONS = 384

# Very common words carry no meaning for matching.
STOP_WORDS = frozenset(
    "a an and are as at be but by can do does for from has have how i if in into is it its me my of on or our so "
    "that the their them then there these they this to up us was we what when where which who why will with you your".split()
)

_WORD = re.compile(r"[a-z0-9]+")


def _stem(word: str) -> str:
    """A tiny stemmer so "embeddings" and "embedding" count as the same word."""
    for suffix in ("ing", "ed", "es", "s"):
        if len(word) > len(suffix) + 3 and word.endswith(suffix):
            return word[: -len(suffix)]
    return word


def tokens(text: str) -> list[str]:
    words = [_stem(w) for w in _WORD.findall(text.lower()) if w not in STOP_WORDS and len(w) > 1]
    return words


def _slot(feature: str) -> tuple[int, float]:
    """Maps a word to one of the 384 slots, with a + or - sign (this keeps collisions from piling up)."""
    digest = hashlib.blake2b(feature.encode(), digest_size=8).digest()
    number = int.from_bytes(digest, "big")
    return number % DIMENSIONS, 1.0 if (number >> 63) & 1 else -1.0


def embed(text: str) -> list[float]:
    """Text in, 384 numbers out (length 1, so a dot product is the cosine similarity)."""
    words = tokens(text)
    counts: dict[str, int] = {}
    for word in words:
        counts[word] = counts.get(word, 0) + 1
    for first, second in zip(words, words[1:]):  # word pairs help match short phrases
        pair = f"{first}_{second}"
        counts[pair] = counts.get(pair, 0) + 1

    vector = [0.0] * DIMENSIONS
    for feature, count in counts.items():
        slot, sign = _slot(feature)
        vector[slot] += sign * (1.0 + math.log(count))  # repeating a word helps, but with diminishing returns

    length = math.sqrt(sum(v * v for v in vector))
    if length == 0:
        return vector
    return [round(v / length, 6) for v in vector]


def cosine(a: list[float] | None, b: list[float] | None) -> float:
    """Similarity of two embeddings, from 0 (unrelated) to 1 (same). Missing vectors give 0."""
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    if norm == 0:
        return 0.0
    return max(0.0, min(1.0, dot / norm))
