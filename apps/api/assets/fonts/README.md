# Bundled PDF fonts

Used by the certificate of reviewing and the decision letter (`src/utils/pdf-fonts.ts`). Read from disk at run time;
nothing is downloaded. Ship this folder with the compiled API (`dist/` resolves `../../assets/fonts`).

| File | Source | Licence |
|---|---|---|
| `NotoSans-Regular.ttf`, `NotoSans-Bold.ttf` | Noto Sans, <https://github.com/notofonts/latin-greek-cyrillic> (hinted TTF) | SIL OFL 1.1: `OFL-latin-greek.txt` |
| `NotoSansTamil-Regular.ttf`, `NotoSansTamil-Bold.ttf` | Noto Sans Tamil, <https://github.com/notofonts/tamil> (hinted TTF) | SIL OFL 1.1: `OFL-tamil.txt` |
| `NotoSansSC-Regular-subset.ttf` | **Modified**: Noto Sans SC (Google Fonts variable font, <https://github.com/google/fonts/tree/main/ofl/notosanssc>) subset to the GB2312 and Big5 level-1 hanzi plus CJK punctuation and fullwidth forms, instantiated at weight 400 and renamed "Noto Sans SC Subset" | SIL OFL 1.1: `OFL-cjk.txt` |

All three are distributed under the SIL Open Font License 1.1, which allows bundling and redistribution with software
provided the licence text and copyright notices stay with the fonts (they do) and the fonts are not sold on their own.
The CJK subset is a Modified Version: it is renamed so it does not use the Reserved Font Name "Source".

The CJK font must have TrueType (`glyf`) outlines: pdf-lib embeds fonts as TrueType CID fonts, and CFF-flavoured OpenType
(for example the `.otf` Noto Sans CJK) renders as wrong glyphs even though its text extracts correctly.

Covered: Latin (including Latin Extended), Greek, Cyrillic, Vietnamese, Tamil, Chinese (Simplified and common Traditional),
kana. Not covered (printed as "?"): Arabic, Hebrew, Devanagari and other Indic scripts, Thai, Korean, and rare hanzi.
