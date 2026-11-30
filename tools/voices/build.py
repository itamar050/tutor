#!/usr/bin/env python3
"""Builds the voice pack (voices/) from tools/voices/catalog.json with Azure Speech.

    python3 tools/voices/build.py            # real voices from Azure (westeurope)
    python3 tools/voices/build.py --fake     # beeps instead of speech: tests the whole pipeline offline

The key goes in the header Ocp-Apim-Subscription-Key. In the cloud session it is added by the
environment's network secret; locally set AZURE_SPEECH_KEY. Many units go into one request with a
long pause between them, and the audio is cut at the pauses (ffmpeg silencedetect). This keeps the
number of requests low (the free tier allows 20 per minute) and spends about one character of quota
per character of text. Finished batches are cached in tools/voices/cache/, so a rerun only pays for
new sentences. Needs ffmpeg.
"""
import hashlib, json, os, re, subprocess, sys, time, urllib.request, urllib.error
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, 'voices')
CACHE = os.path.join(HERE, 'cache')
REGION = os.environ.get('AZURE_SPEECH_REGION', 'westeurope')
URL = f'https://{REGION}.tts.speech.microsoft.com/cognitiveservices/v1'
VOICES = {  # app voice id -> (catalog language, Azure voice, speaking rate)
    'he-f': ('he', 'he-IL-HilaNeural', '-6%'),
    'he-m': ('he', 'he-IL-AvriNeural', '-6%'),
    'en-f': ('en', 'en-US-JennyNeural', '-15%'),
    'en-m': ('en', 'en-US-GuyNeural', '-15%'),
}
LANG = {'he': 'he-IL', 'en': 'en-US'}
BREAK_MS = 1600
BATCH_UNITS, BATCH_CHARS = 60, 2400
FAKE = '--fake' in sys.argv
ONLY = [a.split('=', 1)[1] for a in sys.argv if a.startswith('--voice=')]


def ssml(voice, lang, rate, texts):
    body = f'<break time="{BREAK_MS}ms"/>'.join(escape(t) for t in texts)
    return (f'<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="{LANG[lang]}">'
            f'<voice name="{voice}"><prosody rate="{rate}">{body}</prosody></voice></speak>').encode('utf-8')


last_call = [0.0]


def synth(voice, lang, rate, texts, dest):
    if FAKE:  # one beep per text, length grows with the text, separated by silence
        parts = []
        for i, t in enumerate(texts):
            d = 0.25 + 0.04 * len(t)
            parts.append(f'sine=frequency={300 + (i % 7) * 60}:duration={d:.2f}')
        inputs = sum((['-f', 'lavfi', '-i', p] for p in parts), [])
        sil = ['-f', 'lavfi', '-i', f'anullsrc=r=24000:cl=mono:d={BREAK_MS / 1000}']
        n = len(parts)
        flt = ''.join(f'[{i}:a]aresample=24000,aformat=channel_layouts=mono[a{i}];' for i in range(n))
        # one silence input, split so it can sit between every two beeps
        flt2 = flt + f'[{n}:a]asplit={max(n - 1, 1)}' + ''.join(f'[s{i}]' for i in range(max(n - 1, 1))) + ';'
        seq2 = ''.join(f'[a{i}][s{i}]' if i < n - 1 else f'[a{i}]' for i in range(n))
        cmd = ['ffmpeg', '-y', '-loglevel', 'error'] + inputs + sil + ['-filter_complex', flt2 + f'{seq2}concat=n={2 * n - 1}:v=0:a=1[o]', '-map', '[o]', '-b:a', '48k', dest]
        if n == 1:
            cmd = ['ffmpeg', '-y', '-loglevel', 'error'] + inputs + ['-b:a', '48k', dest]
        subprocess.run(cmd, check=True)
        return
    wait = 3.2 - (time.time() - last_call[0])  # free tier: 20 requests a minute
    if wait > 0:
        time.sleep(wait)
    headers = {'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'tutor-voice-pack'}
    if os.environ.get('AZURE_SPEECH_KEY'):
        headers['Ocp-Apim-Subscription-Key'] = os.environ['AZURE_SPEECH_KEY']
    for attempt in range(6):
        last_call[0] = time.time()
        req = urllib.request.Request(URL, data=ssml(voice, lang, rate, texts), headers=headers, method='POST')
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                open(dest, 'wb').write(r.read())
                return
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503):
                time.sleep(20 * (attempt + 1))
                continue
            raise SystemExit(f'Azure answered {e.code}: {e.read()[:300]!r}. Check the key and the region ({REGION}).')
    raise SystemExit('Azure kept refusing (too many requests). Run again later; finished parts are cached.')


def speech_spans(mp3):
    """[(start, duration)] of the sounding parts, cut at silences longer than ~0.75s."""
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3], capture_output=True, text=True).stdout.strip())
    log = subprocess.run(['ffmpeg', '-i', mp3, '-af', 'silencedetect=noise=-40dB:d=0.75', '-f', 'null', '-'], capture_output=True, text=True).stderr
    starts = [float(x) for x in re.findall(r'silence_start: ([\d.]+)', log)]
    ends = [float(x) for x in re.findall(r'silence_end: ([\d.]+)', log)]
    spans, cur = [], 0.0
    sil = sorted(zip(starts, ends + [dur] * (len(starts) - len(ends))))
    for s, e in sil:
        if s - cur > 0.08:
            spans.append((cur, s - cur))
        cur = e
    if dur - cur > 0.08:
        spans.append((cur, dur - cur))
    pad = 0.04
    return [(max(0.0, s - pad), d + 2 * pad) for s, d in spans]


GAP = 0.08


def compact(src, spans, dest):
    """Write only the speech (short gaps between clips), mono 24 kHz at 32 kbps; return the new spans."""
    flt, labels, new, t = [], [], [], 0.0
    for i, (s, d) in enumerate(spans):
        flt.append(f'[0:a]atrim=start={s:.3f}:duration={d:.3f},asetpts=PTS-STARTPTS,apad=pad_dur={GAP}[c{i}]')
        labels.append(f'[c{i}]')
        new.append((round(t, 3), round(d, 3)))
        t += d + GAP
    flt.append(''.join(labels) + f'concat=n={len(spans)}:v=0:a=1[o]')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-filter_complex', ';'.join(flt), '-map', '[o]',
                    '-ac', '1', '-ar', '24000', '-b:a', '32k', dest], check=True)
    return new


def batches(units):
    cur, n = [], 0
    for u in units:
        if cur and (len(cur) >= BATCH_UNITS or n + len(u['t']) > BATCH_CHARS):
            yield cur
            cur, n = [], 0
        cur.append(u)
        n += len(u['t'])
    if cur:
        yield cur


def render(vid, units, manifest, spent):
    lang, voice, rate = VOICES[vid]
    vdir = os.path.join(OUT, vid)
    os.makedirs(vdir, exist_ok=True)
    os.makedirs(CACHE, exist_ok=True)
    entry = manifest['voices'].setdefault(vid, {'sprites': [], 'clips': {}})
    todo = [u for u in units if u['k'] not in entry['clips']]
    if not todo:
        return

    def do(batch):
        key = hashlib.sha1((voice + rate + str(BREAK_MS) + ('FAKE' if FAKE else '') + '\x00'.join(u['t'] for u in batch)).encode()).hexdigest()[:16]
        cached = os.path.join(CACHE, f'{vid}-{key}.mp3')
        if not os.path.exists(cached):
            synth(voice, lang, rate, [u['t'] for u in batch], cached)
            spent[0] += sum(len(u['t']) for u in batch)
        spans = speech_spans(cached)
        if len(spans) != len(batch):
            if len(batch) == 1:
                spans = [(0.0, float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', cached], capture_output=True, text=True).stdout))]
            else:  # a pause inside a sentence fooled the cutter: split the batch and try again
                mid = len(batch) // 2
                do(batch[:mid])
                do(batch[mid:])
                return
        name = f's{len(entry["sprites"]):03d}-{key[:8]}.mp3'
        spans = compact(cached, spans, os.path.join(vdir, name))  # the cache keeps the original, so a rebuild is free
        idx = len(entry['sprites'])
        entry['sprites'].append(name)
        for u, (s, d) in zip(batch, spans):
            entry['clips'][u['k']] = [idx, round(s, 3), round(d, 3)]
        print(f'  {vid}: {len(entry["clips"])} clips', flush=True)

    for b in batches(todo):
        do(b)


def main():
    cat = json.load(open(os.path.join(HERE, 'catalog.json'), encoding='utf-8'))
    mpath = os.path.join(OUT, 'manifest.json')
    manifest = json.load(open(mpath, encoding='utf-8')) if os.path.exists(mpath) and not FAKE else {'version': 1, 'voices': {}}
    spent = [0]
    for vid, (lang, _, _) in VOICES.items():
        if ONLY and vid not in ONLY:
            continue
        print(f'{vid}: {len(cat[lang])} units')
        render(vid, cat[lang], manifest, spent)
        manifest['built'] = time.strftime('%Y-%m-%d')
        json.dump(manifest, open(mpath, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'done. characters sent to Azure this run: {spent[0]}')


if __name__ == '__main__':
    main()
