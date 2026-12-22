"""A lean forward pass for Chatterbox's speech model.

Same weights and same maths as the Transformers version, without its per-step overhead.
The single-token step is recorded once as a CUDA graph and then replayed on the GPU, because
launching its ~900 small operations from Python takes far longer than running them.
"""
import torch
import torch.nn.functional as F


class FastLlama:
    def __init__(self, model, max_len: int = 800):
        c = model.config
        self.heads = c.num_attention_heads
        self.kv_heads = c.num_key_value_heads
        self.dim = getattr(c, "head_dim", None) or c.hidden_size // self.heads
        self.eps = c.rms_norm_eps
        self.max_len = max_len
        p = next(model.parameters())
        self.layers = []
        for layer in model.layers:
            a, m = layer.self_attn, layer.mlp
            assert layer.training is False
            assert a.q_proj.bias is None and m.gate_proj.bias is None and c.hidden_act == "silu"
            self.layers.append(
                (
                    layer.input_layernorm.weight,
                    torch.cat([a.q_proj.weight, a.k_proj.weight, a.v_proj.weight]),
                    a.o_proj.weight,
                    layer.post_attention_layernorm.weight,
                    torch.cat([m.gate_proj.weight, m.up_proj.weight]),
                    m.down_proj.weight,
                )
            )
        # The joined copies above replace these. Free them.
        for layer in model.layers:
            a, m = layer.self_attn, layer.mlp
            a.q_proj.weight = a.k_proj.weight = a.v_proj.weight = None
            m.gate_proj.weight = m.up_proj.weight = None
        self.norm = model.norm.weight
        self.positions = torch.arange(max_len, device=p.device)
        self.graph = None
        self.split = [self.heads * self.dim, self.kv_heads * self.dim, self.kv_heads * self.dim]
        pos = torch.arange(max_len, device=p.device)[None]
        cos, sin = model.rotary_emb(torch.zeros(1, device=p.device, dtype=torch.float32), pos)
        self.cos, self.sin = cos[None].to(p.dtype), sin[None].to(p.dtype)
        self.cache = torch.zeros(
            len(self.layers), 2, 2, self.kv_heads, max_len, self.dim, dtype=p.dtype, device=p.device
        )

    def _rope(self, x, cos, sin):
        a, b = x.chunk(2, dim=-1)
        return x * cos + torch.cat((-b, a), dim=-1) * sin

    def forward(self, x: torch.Tensor, at: int) -> torch.Tensor:
        """Runs the whole prompt, shape (2, n, width), and returns the last hidden state."""
        where = torch.arange(at, at + x.shape[1], device=x.device)
        return self._run(x, where, self._mask(where))

    def step(self, x: torch.Tensor, at: int) -> torch.Tensor:
        """Runs one token. The result is overwritten by the next call."""
        if self.graph is None:
            self._record(x)
        self.in_x.copy_(x)
        self.in_at.fill_(at)
        self.graph.replay()
        return self.out

    def _record(self, x: torch.Tensor) -> None:
        self.in_x = x.clone().contiguous()
        self.in_at = torch.zeros(1, dtype=torch.long, device=x.device) + self.max_len - 1
        self._run(self.in_x, self.in_at, self._mask(self.in_at))
        self.graph = torch.cuda.CUDAGraph()
        with torch.cuda.graph(self.graph):
            self.out = self._run(self.in_x, self.in_at, self._mask(self.in_at))

    def _mask(self, where: torch.Tensor) -> torch.Tensor:
        return (self.positions[None] <= where[:, None])[None, None]

    def _run(self, x: torch.Tensor, where: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        n = x.shape[1]
        cos, sin = self.cos.index_select(2, where), self.sin.index_select(2, where)
        for i, (norm1, qkv, o, norm2, gate_up, down) in enumerate(self.layers):
            h = F.rms_norm(x, (x.shape[-1],), norm1, self.eps)
            q, k, v = F.linear(h, qkv).split(self.split, dim=-1)
            q = self._rope(q.view(2, n, self.heads, self.dim).transpose(1, 2), cos, sin)
            k = self._rope(k.view(2, n, self.kv_heads, self.dim).transpose(1, 2), cos, sin)
            v = v.view(2, n, self.kv_heads, self.dim).transpose(1, 2)
            keys, values = self.cache[i]
            k, v = keys.index_copy_(2, where, k), values.index_copy_(2, where, v)
            if self.kv_heads != self.heads:
                r = self.heads // self.kv_heads
                k, v = k.repeat_interleave(r, 1), v.repeat_interleave(r, 1)
            h = F.scaled_dot_product_attention(q, k, v, attn_mask=mask)
            x = x + F.linear(h.transpose(1, 2).reshape(2, n, -1), o)
            h = F.rms_norm(x, (x.shape[-1],), norm2, self.eps)
            g, u = F.linear(h, gate_up).chunk(2, dim=-1)
            x = x + F.linear(F.silu(g) * u, down)
        return F.rms_norm(x[:, -1:], (x.shape[-1],), self.norm, self.eps)
