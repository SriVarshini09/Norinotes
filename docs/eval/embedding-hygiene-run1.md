# Embedding hygiene run 1: markdown and boilerplate before the embed call

Generated 2026-12-03T04:22:06.697Z from scripts/eval/fixtures/calibration.json (318 scored pairs), job and career-point texts embedded twice: once exactly as the pipeline built them before the change, once through `cleanForEmbedding` (packages/shared/src/text-hygiene.ts). Spend $0.010.

## Headline

- Mean similarity shift from cleaning: -0.03 similarity points (mean before 0.662, mean after 0.662).
- Shift in distribution units: 0.02 SD of the raw similarity spread (the public audit measured 0.91 SD from markdown alone).
- Strong-vs-weak mean similarity gap: 0.2247 before the strip, 0.2250 after it.
- Cross-class rank stability: 0.4% of strong/pairs-vs-weak pairs flip order under cleaning — the strip is not a no-op; it moves text where layout carried weight.

## Similarity per label class

**Raw text (before):**

| label | n | mean | p25 | median | p75 |
|---|--:|--:|--:|--:|--:|
| strong | 106 | 0.7575 | 0.7279 | 0.7578 | 0.7858 |
| plausible | 106 | 0.6953 | 0.6590 | 0.7026 | 0.7259 |
| weak | 106 | 0.5327 | 0.4713 | 0.5481 | 0.5907 |

**Cleaned text (after):**

| label | n | mean | p25 | median | p75 |
|---|--:|--:|--:|--:|--:|
| strong | 106 | 0.7573 | 0.7279 | 0.7587 | 0.7858 |
| plausible | 106 | 0.6951 | 0.6590 | 0.7022 | 0.7266 |
| weak | 106 | 0.5324 | 0.4703 | 0.5459 | 0.5890 |

**Shift (after - before):**

| label | n | mean | p25 | median | p75 |
|---|--:|--:|--:|--:|--:|
| strong | 106 | -0.0001 | -0.0006 | 0.0000 | 0.0005 |
| plausible | 106 | -0.0003 | -0.0007 | 0.0000 | 0.0003 |
| weak | 106 | -0.0004 | -0.0013 | -0.0000 | 0.0003 |

## Reading

Markdown markers and ATS boilerplate ("What we offer", EEO lines) are content-free: they add tokens that pull the
job vector away from what the requirements say. Stripping them moves every arm of the comparison; what matters is
whether the classes separate more. The per-class table above is the check: if the strong mean rises relative to the
weak mean (or the gap row improves), hygiene is buying ranking quality for free; if the classes move together, it
buys stability and removes a confounder from every future eval (NORI-30's reason to adopt it even when separation
does not improve).
