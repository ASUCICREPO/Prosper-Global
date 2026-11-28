"""Is a transcript real speech-to-text, or noise?

Decision: refuse unreliable transcripts instead of passing them on | speech-to-text always
  returns something. Recordings it could not understand came back as random words in the
  wrong language (Burmese as Malayalam, 42% sure), and Claude then found "needs" in them.
Thresholds (Nov 2026 test set): 13 understood recordings in French, Spanish, Swahili and
  Arabic score 0.81-0.93 word confidence and 0.99+ for the language; 3 not understood score
  0.22-0.30 and 0.34-0.42, so there is wide room on both sides.
Whisper on audio it can't understand may also repeat one word for minutes with a good score
  (Myanmar test file: the same Sinhala word ~30 times at -0.27), so repetition is checked too.
"""

import zlib

MIN_WORD_CONFIDENCE = 0.5      # Amazon Transcribe: average over all words
MIN_LANGUAGE_SCORE = 0.5       # detected language; dialects are added up (ar-AE + ar-SA)
MIN_WORDS = 5
NO_SPEECH = ('no speech was found', 'almost no speech was found')
MAX_REPETITION = 2.4          # Whisper's own limit: text that compresses more than this is looping
MAX_REPEATED_SHARE = 0.2      # share of the text in looping segments
MIN_WHISPER_LOGPROB = -0.8     # Whisper: understood -0.15 to -0.4, not understood -1.6 to -2.0


def _base(code):
    return str(code or '').split('-')[0].lower()


def transcribe_quality(transcript_data, detected=True):
    """(confidence 0-1 or None, problem or '') for an Amazon Transcribe result.
    `detected`: the language was auto-detected, so its score counts too."""
    results = transcript_data.get('results', {})
    scores = []
    for item in results.get('items', []):
        if item.get('type') == 'pronunciation':
            try:
                scores.append(float(item['alternatives'][0]['confidence']))
            except (KeyError, IndexError, TypeError, ValueError):
                continue
    if not scores:
        return None, '' if results.get('transcripts', [{}])[0].get('transcript', '').strip() else NO_SPEECH[0]
    confidence = sum(scores) / len(scores)
    if len(scores) < MIN_WORDS:
        return confidence, NO_SPEECH[1]
    if confidence < MIN_WORD_CONFIDENCE:
        return confidence, f'the words could not be recognized reliably ({confidence:.0%} confidence)'
    if detected:
        languages = {}
        for entry in results.get('language_identification') or []:
            try:
                languages[_base(entry['code'])] = languages.get(_base(entry['code']), 0) + float(entry['score'])
            except (KeyError, TypeError, ValueError):
                continue
        score = languages.get(_base(results.get('language_code')))
        if score is not None and score < MIN_LANGUAGE_SCORE:
            return confidence, f'the language could not be identified ({score:.0%} sure)'
    return confidence, ''


def whisper_quality(reply):
    """(confidence 0-1 or None, problem or '') for a Whisper result."""
    segments = [s for s in reply.get('segments') or [] if isinstance(s, dict) and str(s.get('text') or '').strip()]
    if sum(len(str(s['text']).split()) for s in segments) < MIN_WORDS:
        return None, NO_SPEECH[1]
    weighted = [(s['avg_logprob'], max(0.1, float(s.get('end') or 0) - float(s.get('start') or 0)))
                for s in segments if isinstance(s.get('avg_logprob'), (int, float))]
    words = [w['score'] for s in segments for w in s.get('words') or [] if isinstance(w, dict) and isinstance(w.get('score'), (int, float))]
    confidence = sum(words) / len(words) if words else None
    if weighted:
        logprob = sum(p * d for p, d in weighted) / sum(d for _, d in weighted)
        if logprob < MIN_WHISPER_LOGPROB:
            return confidence, f'the words could not be recognized reliably (score {logprob:.1f})'
    if _repeated_share(segments) > MAX_REPEATED_SHARE:
        return confidence, 'the text repeats the same words over and over, which means the speech was not understood'
    scripts = _scripts(''.join(str(s['text']) for s in segments))
    if scripts > 1:
        return confidence, 'the text mixes several writing systems, which means the speech was not understood'
    if not weighted and confidence is not None and confidence < 0.35:
        return confidence, f'the words could not be recognized reliably ({confidence:.0%} confidence)'
    return confidence, ''


def _repetition(text):
    data = text.encode('utf-8')
    return len(data) / len(zlib.compress(data)) if data else 0


def _repeated_share(segments):
    """Share of the text (by length) in segments that loop."""
    total = sum(len(str(s['text'])) for s in segments)
    looping = sum(len(str(s['text'])) for s in segments if len(str(s['text'])) >= 40 and _repetition(str(s['text'])) > MAX_REPETITION)
    whole = ' '.join(str(s['text']) for s in segments)
    return 1.0 if len(whole) >= 200 and _repetition(whole) > 2 * MAX_REPETITION else looping / total if total else 0


_BLOCKS = (('latin', 0x41, 0x24F), ('cyrillic', 0x400, 0x52F), ('arabic', 0x600, 0x77F), ('devanagari', 0x900, 0x97F), ('bengali', 0x980, 0x9FF),
           ('gurmukhi', 0xA00, 0xA7F), ('gujarati', 0xA80, 0xAFF), ('tamil', 0xB80, 0xBFF), ('telugu', 0xC00, 0xC7F), ('kannada', 0xC80, 0xCFF),
           ('malayalam', 0xD00, 0xD7F), ('sinhala', 0xD80, 0xDFF), ('thai', 0xE00, 0xE7F), ('burmese', 0x1000, 0x109F), ('georgian', 0x10A0, 0x10FF),
           ('ethiopic', 0x1200, 0x137F), ('khmer', 0x1780, 0x17FF), ('kana', 0x3040, 0x30FF), ('cjk', 0x4E00, 0x9FFF), ('hangul', 0xAC00, 0xD7AF))


def _scripts(text):
    """Writing systems that make up at least a tenth of the letters (Latin loanwords don't count)."""
    counts, letters = {}, 0
    for ch in text:
        if ch.isalpha():
            letters += 1
            name = next((n for n, low, high in _BLOCKS if low <= ord(ch) <= high), None)
            if name:
                counts[name] = counts.get(name, 0) + 1
    return sum(1 for name, n in counts.items() if n >= 0.1 * letters and (name != 'latin' or n >= 0.5 * letters))
