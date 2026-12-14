"""Builds the spoken chat clips in public/audio/ with the offline eSpeak NG engine (Odia voice).
   pip install espeakng-loader ; python3 tools/make_voice.py   (needs ffmpeg)
   The clips are robotic. To get real voices, record friends and drop their files over these (see public/audio/README.txt)."""
import ctypes, json, os, subprocess, tempfile, wave
import espeakng_loader as E

# index = position in CHAT_PHRASES. Odia spellings are phonetic; edit them to taste and re-run.
# (espeak voice, text) – index = position in CHAT (public/app.js) and CHAT_PHRASES (src/game.js)
LINES = [
    ("or", "ଭକ୍ ମଗ୍!"),                       # 0 Bhak mg!        (Odia)
    ("en", "Wah legend!"),                  # 1                 (English)
    ("hi", "जल्दी खेल!"),                       # 2 Jaldi khel!     (Hindi)
    ("hi", "क्या चाल है!"),                      # 3 Kya chaal hai!  (Hindi)
    ("hi", "ओए होए!"),                         # 4 Oye hoye!       (Hindi)
    ("hi", "एक और राउंड?"),                    # 5 Ek aur round?   (Hindi)
    ("hi", "शेर जब दो कदम पीछे जाता है"),        # 6 Sher jab do...  (Hindi)
    ("en", "G G!"),                         # 7 GG!             (English)
    ("or", "ଆରେ ବାବା!"),                       # 8 Are baba!       (Odia)
    ("or", "ଭଲ ଖେଳ!"),                         # 9 Bhala khela!    (Odia)
]
out = os.path.join(os.path.dirname(__file__), '..', 'public', 'audio')
lib = ctypes.CDLL(E.get_library_path())
CB = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.POINTER(ctypes.c_short), ctypes.c_int, ctypes.c_void_p)
chunks = []
def cb(wav, n, ev):
    if wav and n > 0: chunks.append(ctypes.string_at(wav, n * 2))
    return 0
cbf = CB(cb)
rate = lib.espeak_Initialize(1, 0, E.get_data_path().encode(), 0)   # 1 = retrieve samples
lib.espeak_SetSynthCallback(cbf)
lib.espeak_SetParameter(1, 140, 0)   # rate
lib.espeak_SetParameter(2, 200, 0)   # volume
lib.espeak_SetParameter(3, 60, 0)    # pitch
manifest = {}
for i, (voice, text) in enumerate(LINES):
    chunks.clear()
    assert lib.espeak_SetVoiceByName(voice.encode()) == 0, voice + ' voice missing'
    b = text.encode('utf-8')
    lib.espeak_Synth(b, len(b) + 1, 0, 0, 0, 1, None, None)
    lib.espeak_Synchronize()
    tmp = tempfile.mktemp(suffix='.wav')
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(b''.join(chunks))
    name = f'phrase{i}.mp3'
    # normalise to a loud, even level
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp, '-af',
                    'silenceremove=start_periods=1:start_threshold=-50dB,loudnorm=I=-12:TP=-1,apad=pad_dur=0.05',
                    '-ar', '22050', '-b:a', '56k', os.path.join(out, name)], check=True)
    os.remove(tmp)
    manifest[str(i)] = name
json.dump(manifest, open(os.path.join(out, 'manifest.json'), 'w'), indent=1)
print('made', len(manifest), 'clips at', rate, 'Hz')
