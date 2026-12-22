"""Sage's cloned voice: Chatterbox Multilingual, loaded once and kept in GPU memory."""
import threading
import time
from pathlib import Path

import librosa
import numpy as np
import torch
import torch.nn.functional as F
from chatterbox.models.s3tokenizer import S3_TOKEN_RATE, drop_invalid_tokens
from chatterbox.models.s3gen import S3GEN_SR
from chatterbox.models.t3 import T3
from chatterbox.models.t3.modules.t3_config import T3Config
from chatterbox.mtl_tts import ChatterboxMultilingualTTS, punc_norm
from safetensors.torch import load_file

from fast_llama import FastLlama

# (folder, speech model, sound decoder)
MODELS = {
    "hindi": ("hindi", "t3_hi.safetensors", "s3gen_v3.pt"),
    "multilingual": ("base", "t3_mtl23ls_v3.safetensors", "s3gen.pt"),
}


class Cancelled(Exception):
    pass


def trim_silence(wav: np.ndarray) -> np.ndarray:
    """The model leaves about half a second of silence after each sentence. Keep a natural pause."""
    hop = S3GEN_SR // 100
    frames = wav[: len(wav) // hop * hop].reshape(-1, hop)
    loud = np.flatnonzero((frames**2).mean(axis=1) > 10 ** (-48 / 10))
    if not len(loud):
        return wav
    start = max(0, loud[0] - 4) * hop
    end = min(len(wav), (loud[-1] + 22) * hop)
    wav = wav[start:end].copy()
    fade = min(len(wav), hop)
    wav[-fade:] *= np.linspace(1, 0, fade, dtype=wav.dtype)
    return wav


class VoiceEngine:
    def __init__(self, models: Path, t3_name: str = "hindi", half: bool = True):
        if not torch.cuda.is_available():
            raise RuntimeError("no-gpu")
        self.lock = threading.Lock()
        self.models = models
        self.dtype = torch.bfloat16 if half else torch.float32
        self.tts = self._load(t3_name)
        self.sample_rate = S3GEN_SR
        self.reference: Path | None = None

    def _load(self, name: str) -> ChatterboxMultilingualTTS:
        from chatterbox.models.s3gen import S3Gen
        from chatterbox.models.tokenizers import tokenizer as tokenizers
        from chatterbox.models.voice_encoder import VoiceEncoder

        folder, t3_file, gen_file = MODELS[name]
        base = self.models / "base"

        ve = VoiceEncoder()
        ve.load_state_dict(torch.load(base / "ve.pt", map_location="cpu", weights_only=True))

        # Built without memory first, then filled in half precision. This needs far less RAM.
        t3 = T3(T3Config.multilingual())
        t3.load_state_dict(load_file(self.models / folder / t3_file))
        t3 = t3.to(device="cuda", dtype=self.dtype).eval()
        self.llama = FastLlama(t3.tfmr)
        # The fast version keeps its own copy of the weights.
        t3.tfmr.layers = torch.nn.ModuleList()

        gen = S3Gen()
        missing, extra = gen.load_state_dict(
            torch.load(self.models / folder / gen_file, map_location="cpu", weights_only=True, mmap=True),
            strict=False,
        )
        # These two are fixed tables the decoder makes itself. Anything else missing is a real problem.
        if extra or set(missing) - {"tokenizer._mel_filters", "tokenizer.window"}:
            raise RuntimeError("The voice model files do not match")
        # Only needed for Chinese, and it would download extra files.
        tokenizers.ChineseCangjieConverter = lambda *_args, **_kwargs: None
        tokenizer = tokenizers.MTLTokenizer(str(base / "grapheme_mtl_merged_expanded_v1.json"))
        return ChatterboxMultilingualTTS(
            t3, gen.to("cuda").eval(), ve.to("cuda").eval(), tokenizer, "cuda"
        )

    def set_reference(self, wav: Path) -> None:
        with self.lock, torch.inference_mode():
            self.tts.prepare_conditionals(str(wav))
            self.reference = wav

    @torch.inference_mode()
    def _tokens(self, text: str, lang: str, exaggeration: float, cfg: float, temperature: float, cancel):
        t3 = self.tts.t3
        cond = self.tts.conds.t3
        cond.emotion_adv = torch.full((1, 1, 1), exaggeration, device="cuda")
        cond = cond.to(device="cuda", dtype=self.dtype)

        ids = self.tts.tokenizer.text_to_tokens(punc_norm(text), language_id=lang).to("cuda")
        ids = F.pad(F.pad(ids, (1, 0), value=t3.hp.start_text_token), (0, 1), value=t3.hp.stop_text_token)
        ids = torch.cat([ids, ids]).long()

        start = torch.full((2, 1), t3.hp.start_speech_token, dtype=torch.long, device="cuda")
        embeds, _ = t3.prepare_input_embeds(
            t3_cond=cond, text_tokens=ids, speech_tokens=start, cfg_weight=cfg
        )
        bos = t3.speech_emb(start) + t3.speech_pos_emb.get_fixed_embedding(0)
        prompt = torch.cat([embeds, bos], dim=1).to(self.dtype)
        at = prompt.shape[1]
        hidden = self.llama.forward(prompt, 0)

        # A spoken token lasts 1/25 s. Speech far longer than the text means the model got lost.
        limit = min(900, 60 + ids.shape[1] * 6, self.llama.max_len - at - 1)
        seen = start[:1].clone()
        tokens: list[torch.Tensor] = []
        for i in range(limit):
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            logits = t3.speech_head(hidden[:, -1]).float()
            logits = logits[:1] + cfg * (logits[:1] - logits[1:2])
            # Repetition penalty, then temperature, then min-p: the same steps as the original.
            picked = logits.gather(1, seen)
            logits.scatter_(1, seen, torch.where(picked < 0, picked * 1.2, picked / 1.2))
            probs = torch.softmax(logits / temperature, dim=-1)
            probs = torch.where(probs < 0.05 * probs.max(), 0.0, probs)
            token = torch.multinomial(probs, 1)
            tokens.append(token)
            if token.item() == t3.hp.stop_speech_token:
                break
            seen = torch.cat([seen, token], dim=1)
            step = t3.speech_emb(token) + t3.speech_pos_emb.get_fixed_embedding(i + 1)
            hidden = self.llama.step(step.expand(2, -1, -1).to(self.dtype), at + i)
        return torch.cat(tokens, dim=1)[0]

    def speak(
        self,
        text: str,
        lang: str,
        exaggeration: float = 0.5,
        cfg: float = 0.5,
        temperature: float = 0.7,
        speed: float = 1.0,
        quick: bool = False,
        cancel: threading.Event | None = None,
    ) -> tuple[np.ndarray, dict]:
        with self.lock, torch.inference_mode():
            if self.tts.conds is None:
                raise RuntimeError("no-reference")
            t0 = time.perf_counter()
            tokens = drop_invalid_tokens(
                self._tokens(text, lang, exaggeration, cfg, temperature, cancel)
            ).to("cuda")
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            t1 = time.perf_counter()
            # Half precision changes the sound by about 1% and halves the time.
            with torch.autocast("cuda", torch.bfloat16):
                mel = self.tts.s3gen.flow_inference(
                    tokens,
                    ref_dict=self.tts.conds.gen,
                    n_cfm_timesteps=4 if quick else 10,
                    finalize=True,
                )
            mel = (mel[0] if isinstance(mel, tuple) else mel).float()
            wav, _ = self.tts.s3gen.hift_inference(mel)
            # Same short fade-in the original uses to hide the end of the reference clip.
            fade = self.tts.s3gen.trim_fade
            wav[:, : len(fade)] *= fade
            wav = wav.squeeze(0).float().cpu().numpy()
            wav = wav[: max(1, len(tokens) - 1) * (S3GEN_SR // S3_TOKEN_RATE)]
            wav = trim_silence(wav)
            t2 = time.perf_counter()
            if abs(speed - 1) > 0.01:
                wav = librosa.effects.time_stretch(wav, rate=speed)
            # Chatterbox's own inaudible watermark stays on every clip.
            wav = self.tts.watermarker.apply_watermark(wav, sample_rate=S3GEN_SR)
            t3 = time.perf_counter()
        return np.asarray(wav, dtype=np.float32), {
            "audio_s": round(len(wav) / S3GEN_SR, 2),
            "total_s": round(t3 - t0, 2),
            "tokens_s": round(t1 - t0, 2),
            "decode_s": round(t2 - t1, 2),
            "watermark_s": round(t3 - t2, 2),
            "tokens": len(tokens),
        }
