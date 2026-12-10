# Image Modification

| Action | How |
|--------|-----|
| Edit | Update the page's saved prompt **first**, then regenerate only that page with the confirmed backend/model and applicable references |
| Add | Specify position, create prompt, generate, renumber subsequent files `NN+1`, update outline |
| Delete | After explicit user request, archive removed files outside the active sequence, renumber subsequent `NN-1`, update outline |

Always update the prompt file before regenerating — it's the source of truth and makes changes reproducible.
Back up any existing prompt, image, or outline before overwriting, without overwriting earlier backups. New comparison candidates may use a distinct revision suffix instead.
After adding/deleting/renumbering, update outline entries, page numbers in prompt bodies, reference paths, and active output filenames together; do not treat archived candidates as active cards.
The local image generator does not accept session IDs. Use the same confirmed provider/model and applicable refs instead.
Changing the cover changes the anchor: ask whether dependent pages should be regenerated, rather than automatically charging for an entire new series.

Text correction policy:

- If a card's title, body copy, tags, or any other rendered text is misspelled, garbled, hard to read, or visually weak, do not patch the bitmap with code.
- For text-correction regenerations, write a new prompt file and a new output path so the flawed candidate is preserved for comparison.
- Post-processing is limited to crop, resize, compression, or format conversion that does not alter text or the main composition.
