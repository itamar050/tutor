#!/usr/bin/env python3
"""Builds the voice pack (voices/) from tools/voices/catalog.json with free, offline Piper voices.

No account, no key, no payment. Needs: pip install piper-tts (in a virtualenv), ffmpeg, and the
model files (MIT licensed, from huggingface.co/rhasspy/piper-voices):
    he_IL-saspeech-medium.onnx(.json)   Hebrew (the app uses it for both woman and man)
    en_US-amy-medium.onnx(.json)        English, woman
    en_US-ryan-medium.onnx(.json)       English, man

    MODELS=/path/to/models python tools/voices/build_piper.py [--voice=he-m] [--limit=50]

Every unit is synthesized on its own (so clip boundaries are exact), trimmed of silence, and
packed into sprites of ~80 clips (mono 22 kHz mp3, 32 kbps) with their offsets in voices/manifest.json.
"""
import json, os, subprocess, sys, time, wave
import numpy as np
from piper import PiperVoice
from piper.config import SynthesisConfig

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, 'voices')
MODELS = os.environ.get('MODELS', os.path.join(HERE, 'models'))
VOICES = {  # app voice id -> (catalog language, model, speaking-speed factor: >1 is slower)
    'he-m': ('he', 'he_IL-saspeech-medium.onnx', 1.08),
    'en-f': ('en', 'en_US-amy-medium.onnx', 1.15),
    'en-m': ('en', 'en_US-ryan-medium.onnx', 1.15),
}
PER_SPRITE, GAP = 80, 0.08
ONLY = [a.split('=', 1)[1] for a in sys.argv if a.startswith('--voice=')]
LIMIT = next((int(a.split('=', 1)[1]) for a in sys.argv if a.startswith('--limit=')), None)


def trim(x, sr, thr=0.012, pad=0.03):
    """Cut leading/trailing silence, keep a short pad."""
    idx = np.where(np.abs(x) > thr)[0]
    if not len(idx):
        return x[: int(0.1 * sr)]
    a, b = max(0, idx[0] - int(pad * sr)), min(len(x), idx[-1] + int(pad * sr))
    return x[a:b]


def synth(voice, cfg, text):
    chunks = list(voice.synthesize(text, cfg))
    if not chunks:
        return np.zeros(1, dtype=np.float32), 22050
    return np.concatenate([c.audio_float_array for c in chunks]), chunks[0].sample_rate


def write_sprite(path, clips, sr):
    """clips: list of float arrays -> mp3 at path; returns [(start, dur)]."""
    gap = np.zeros(int(GAP * sr), dtype=np.float32)
    parts, spans, t = [], [], 0.0
    for c in clips:
        parts += [c, gap]
        spans.append((round(t, 3), round(len(c) / sr, 3)))
        t += (len(c) + len(gap)) / sr
    pcm = (np.clip(np.concatenate(parts), -1, 1) * 32767).astype('<i2').tobytes()
    tmp = path + '.wav'
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp, '-ac', '1', '-b:a', '32k', path], check=True)
    os.remove(tmp)
    return spans


def main():
    cat = json.load(open(os.path.join(HERE, 'catalog.json'), encoding='utf-8'))
    os.makedirs(OUT, exist_ok=True)
    mpath = os.path.join(OUT, 'manifest.json')
    manifest = json.load(open(mpath, encoding='utf-8')) if os.path.exists(mpath) else {'version': 2, 'voices': {}}
    manifest['engine'] = 'piper'
    for vid, (lang, model, speed) in VOICES.items():
        if ONLY and vid not in ONLY:
            continue
        voice = PiperVoice.load(os.path.join(MODELS, model))
        cfg = SynthesisConfig(length_scale=speed)
        units = cat[lang][:LIMIT] if LIMIT else cat[lang]
        entry = {'sprites': [], 'clips': {}}
        vdir = os.path.join(OUT, vid)
        os.makedirs(vdir, exist_ok=True)
        for f in os.listdir(vdir):
            os.remove(os.path.join(vdir, f))
        t0, batch, keys = time.time(), [], []
        sr = 22050

        def flush():
            name = f's{len(entry["sprites"]):03d}.mp3'
            spans = write_sprite(os.path.join(vdir, name), batch, sr)
            i = len(entry['sprites'])
            entry['sprites'].append(name)
            for k, (s, d) in zip(keys, spans):
                entry['clips'][k] = [i, s, d]

        for n, u in enumerate(units):
            x, sr = synth(voice, cfg, u['t'])
            batch.append(trim(x, sr))
            keys.append(u['k'])
            if len(batch) == PER_SPRITE:
                flush()
                batch, keys = [], []
                print(f'  {vid}: {n + 1}/{len(units)}  ({time.time() - t0:.0f}s)', flush=True)
        if batch:
            flush()
        manifest['voices'][vid] = entry
        json.dump(manifest, open(mpath, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print(f'{vid}: {len(entry["clips"])} clips in {len(entry["sprites"])} files, {time.time() - t0:.0f}s')


if __name__ == '__main__':
    main()
