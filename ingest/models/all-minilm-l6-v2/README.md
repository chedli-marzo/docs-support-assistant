# all-MiniLM-L6-v2 tokenizer

`tokenizer.json` is the tokenizer of [sentence-transformers/all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2), unchanged.

- Source: <https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41/tokenizer.json>
- Revision: `1110a243fdf4706b3f48f1d95db1a4f5529b4d41`
- sha256: `be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037`
- License: Apache-2.0, copy in [`LICENSE`](LICENSE).

`ingest/chunks.py` uses it to count tokens, so every chunk stays at or under 200 MiniLM tokens, below the model's 256-token input.

As shipped, the file truncates at 128 tokens and pads to 128, so every text would count 128 tokens. `load_token_counter` turns both off. The v2 embedder must change them too (spec 009, Notes for other tickets).
