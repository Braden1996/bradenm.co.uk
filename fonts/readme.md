# Font generation

`bun cli site fonts` cuts the web fonts from `source/`, using HarfBuzz. Ordinary Astro
builds use the committed fonts.

The existing subsets retain Latin characters, punctuation, kerning and ligatures.
Source Sans also retains its full weight axis, real small capitals and capital
punctuation. Newsreader is instanced at weight 400 and optical size 18 before
subsetting. Its missing-glyph outline and license URL are explicitly retained,
and the instance keeps the source timestamp.
Caveat already has its final static weight and Latin glyph set; its contextual
alternates and hints remain intact.

## The committed files

The committed fonts were cut earlier with fonttools and are kept because they are smaller. Compared
on 26 December 2026, the command's own fonts have the same outlines, widths, names and features, and
the same kerning across about 113,000 pairs of glyphs, but are larger: Source Sans by 3,292 B,
Newsreader by 508 B in total and Recoleta by 188 B. HarfBuzz keeps Source Sans's shared outline
routines, because its option to unpack them damages the accented letters of this variable font.
Run the command when the character set or a source font changes, and look at the sizes before
committing the result. Caveat is not cut again.

The committed files also use the optional
[WOFF2 horizontal-metrics transform](https://www.w3.org/TR/WOFF2/#hmtx_table_format).
It compresses repeated bearing information without changing the decoded font.

The 9 September 2026 transformation reduced the shipped fonts as follows:

| Font               | Before    | After     | Saved   |
| ------------------ | --------- | --------- | ------- |
| Source Sans        | 25,492 B  | 25,492 B  | 0 B     |
| Recoleta           | 17,740 B  | 17,648 B  | 92 B    |
| Newsreader regular | 18,060 B  | 17,808 B  | 252 B   |
| Newsreader italic  | 19,224 B  | 18,900 B  | 324 B   |
| Caveat             | 50,904 B  | 50,500 B  | 404 B   |
| Total              | 131,420 B | 130,348 B | 1,072 B |

Every decoded table remains byte-identical to the previous committed fonts,
except the container checksums and Newsreader's now reproducible modification
timestamps. The generation commands were replayed locally with the pinned
fonttools and Brotli versions and reproduced all five files byte-for-byte.

These are small additional savings because the original pipeline already does
most useful subsetting. Keeping Source Sans subroutines increased its size to
28,476 B; rebuilding them increased it to 26,352 B; restricting its weight axis
to 400–700 increased it to 25,900 B. Those alternatives were not adopted. Removing
kerning or small capitals, changing outlines, or limiting the fonts to today's
visible text would change rendering or reduce support for book titles and future
content.
