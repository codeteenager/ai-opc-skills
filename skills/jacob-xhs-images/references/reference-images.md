# Reference Images

User-supplied refs are **separate from** the internal "image-1 as anchor" chain (Step 3). Direct refs normally establish the cover; the cover then anchors later cards.

**Intake**: via `--ref <files...>` or paths pasted in conversation.
- File path → copy to `refs/NN-ref-{slug}.{ext}`
- Attached without a path → use the host's attachment access to save a local copy. If unavailable, ask for an accessible path. A text-only style fallback needs user agreement and cannot replace a request to preserve the exact subject.

**Usage modes** (per reference):

| Usage | Effect |
|-------|--------|
| `direct` | Pass the file to the backend (typically on image 1 only, so the anchor propagates through the chain) |
| `style` | Extract style traits and append to every card's prompt body |
| `palette` | Extract hex colors and append to every card's prompt body |

Record refs in each affected card's prompt frontmatter:

```yaml
references:
  - ref_id: 01
    filename: 01-ref-brand.png
    path: /absolute/path/image-cards/topic/refs/01-ref-brand.png
    usage: direct
```

At generation time verify files exist, read the selected backend's capability guide, and map `usage: direct` to its real reference parameter. Frontmatter alone does not transmit images.
If direct refs are unsupported, stop and ask for a compatible model or explicit permission for a text-only fallback; never silently omit them.
Image 1 takes the user's direct refs. Images 2+ normally use image 1 as their reference, not a growing chain of generated cards. For precise subject identity, prefer original user refs when requested and within model limits; do not promise identity preservation from cover-only refs.
For `style`/`palette`, visually inspect refs and embed extracted traits in every prompt. If the host cannot inspect images, ask for a description rather than inventing colors or features.
