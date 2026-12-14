Spoken chat lines
=================
Order of preference when someone sends a phrase:
  1. the phone's own natural voice in that phrase's language (Odia if it has one, else a Hindi voice saying the Odia words;
     Hindi lines -> Hindi voice; English lines -> Indian/British English voice)
  2. if the phone has no suitable voice: the robotic clip phrase<N>.mp3 from this folder (made offline, see manifest.json)
  3. last resort: an air-horn sound

To use real voices, record friends saying each line and replace phrase0.mp3 ... phrase9.mp3 (same names). Recorded clips are
only used when the phone has no natural voice for that language; to always prefer your recordings, tell me and I will flip the order.

  0 Bhak mg! (Odia)           5 Ek aur round? (Hindi)
  1 Wah legend! (English)     6 Sher jab do kadam peeche jata hai (Hindi)
  2 Jaldi khel! (Hindi)       7 GG! (English)
  3 Kya chaal hai! (Hindi)    8 Are baba! (Odia)
  4 Oye hoye! (Hindi)         9 Bhala khela! (Odia)

Regenerate the robotic ones after editing tools/make_voice.py:  pip install espeakng-loader ; python3 tools/make_voice.py
