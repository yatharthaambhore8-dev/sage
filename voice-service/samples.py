"""Makes the voice test samples: python samples.py <models> <reference.wav> <out folder> <model name>"""
import sys
import time
from pathlib import Path

import soundfile as sf
import torch

from engine import VoiceEngine

SAMPLES = [
    ("hindi-1", "hi", "नमस्ते, मैं सेज हूँ। बताइए, आज मैं आपकी क्या मदद कर सकती हूँ?"),
    ("hindi-2", "hi", "आपकी फ़ाइल मिल गई है। क्या मैं उसे अभी खोल दूँ?"),
    ("hindi-3", "hi", "चिंता मत कीजिए, सब ठीक हो जाएगा। थोड़ा आराम कर लीजिए।"),
    ("hinglish-1", "hi", "ठीक है, मैंने क्रोम खोल दिया है और वॉल्यूम चालीस प्रतिशत कर दिया है।"),
    ("hinglish-2", "hi", "आपके डाउनलोड्स फ़ोल्डर में तीन पीडीएफ़ फ़ाइल्स मिली हैं। कौन सी ओपन करूँ?"),
    ("english-1", "en", "Good evening. Everything is ready, so tell me what you would like to do."),
    ("english-2", "en", "I found the report you were looking for. Shall I open it now?"),
]

models, reference, out, name = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4]
out.mkdir(parents=True, exist_ok=True)
t = time.perf_counter()
engine = VoiceEngine(models, name)
engine.set_reference(reference)
print(f"{name}: loaded in {time.perf_counter() - t:.1f} s, {torch.cuda.memory_allocated() / 1e9:.2f} GB")
engine.speak("नमस्ते।", "hi")
for file, lang, text in SAMPLES:
    wav, stats = engine.speak(text, lang)
    sf.write(out / f"{file}.wav", wav, engine.sample_rate, subtype="PCM_16")
    print(file, stats)
print(
    f"peak GPU memory: {torch.cuda.max_memory_allocated() / 1e9:.2f} GB used, "
    f"{torch.cuda.max_memory_reserved() / 1e9:.2f} GB reserved"
)
