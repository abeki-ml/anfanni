"""Turning text into "meaning numbers" (embeddings) and finding the closest text.

An embedding is a list of numbers that stands for a piece of text. Texts about the
same thing get similar lists, so we can find the lesson chunk that best matches a
question by comparing lists (this is called cosine similarity: 1.0 = same direction,
0 = unrelated).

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


def chunk_text(text: str, size: int = 500, overlap: int = 50) -> list[str]:
    """Cuts a long text into pieces of about `size` characters that overlap a little.

    We cut at the end of a paragraph or line where possible so a chunk is not sliced
    in the middle of a sentence. Overlap keeps an idea from being lost at a cut.
    """
    text = text.strip()
    if not text:
        return []
    if len(text) <= size:
        return [text]

    chunks: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + size, len(text))
        if end < len(text):
            cut = max(text.rfind("\n", start + size // 2, end), text.rfind(". ", start + size // 2, end))
            if cut != -1:
                end = cut + 1
        piece = text[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)
    return chunks


def top_matches(question: str, items: list[tuple[object, list[float] | None]], limit: int = 4) -> list[tuple[object, float]]:
    """Ranks (label, embedding) pairs by similarity to the question. Returns the best `limit`, best first."""
    query = embed(question)
    scored = [(label, cosine(query, vector)) for label, vector in items]
    scored = [pair for pair in scored if pair[1] > 0]
    scored.sort(key=lambda pair: pair[1], reverse=True)
    return scored[:limit]
