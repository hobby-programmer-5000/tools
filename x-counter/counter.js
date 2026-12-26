// Counting logic for the X post length counter. No DOM here, so it can be tested in Node.
// The breakdown walks the text the same way twitter-text's parseTweet does, and a test checks that
// the two agree. The one difference is on purpose: twitter-text's emoji list is old and counts the parts
// of a newer combined emoji one by one, so whole emoji are also found here (EMOJI below).

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.XCounter = factory(root.twttrText);
})(typeof self !== "undefined" ? self : this, function (tt) {
  "use strict";

  const LIMITS = { standard: 280, premium: 25000 };
  const base = tt.configs.defaults;
  // Characters X refuses to post (twitter-text's invalid_chars_group).
  const INVALID = /[\uFFFE\uFEFF\uFFFF]/;
  // One emoji as a reader sees it: with a skin tone, joined by U+200D, in emoji style (U+FE0F), or a single
  // character that is an emoji by itself. Digits, #, *, keycaps and flags are left to twitter-text.
  const PART = "(?:\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}|\\p{Extended_Pictographic}\\uFE0F?)";
  const EMOJI = new RegExp(PART + "(?:\\u200D" + PART + ")+|\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}"
    + "|\\p{Extended_Pictographic}\\uFE0F|(?=\\p{Extended_Pictographic})\\p{Emoji_Presentation}", "gu");

  function configFor(limit) {
    return Object.assign({}, base, { maxWeightedTweetLength: limit });
  }

  function weightOf(codePoint) {
    for (const r of base.ranges) {
      if (codePoint >= r.start && codePoint <= r.end) return r.weight;
    }
    return base.defaultWeight;
  }

  // Splits the text into what X counts: 1-unit characters, 2-unit characters,
  // links (a fixed 23 each) and emoji (2 each). Indices are UTF-16, like JS strings.
  // With a limit, also finds where the text stops fitting (cutAt), walking the same way.
  // parseTweet's validRangeEnd cannot be used for that: it stops at the first character
  // X rejects, so one invisible U+FEFF would mark the whole post as cut off.
  function breakdown(text, limit) {
    const maxUnits = (limit || Infinity) * base.scale;
    const urls = tt.extractUrlsWithIndices(text, { extractUrlsWithoutProtocol: true });
    const emoji = base.emojiParsingEnabled ? tt.parseEmoji(text) : [];
    const urlAt = new Map(urls.map((u) => [u.indices[0], u.indices[1]]));
    const emojiAt = new Map(emoji.map((e) => [e.indices[0], e.indices[1]]));
    if (base.emojiParsingEnabled) {
      for (const m of text.matchAll(EMOJI)) {
        const end = m.index + m[0].length;
        if (end > (emojiAt.get(m.index) || 0)) emojiAt.set(m.index, end);
      }
    }

    const out = { single: 0, double: 0, other: 0, otherUnits: 0, links: 0, emoji: 0, units: 0, cutAt: -1 };
    const add = (at, units) => {
      if (out.cutAt < 0 && out.units + units > maxUnits) out.cutAt = at;
      out.units += units;
    };
    let i = 0;
    while (i < text.length) {
      if (urlAt.has(i)) {
        out.links += 1;
        add(i, base.transformedURLLength * base.scale);
        i = urlAt.get(i);
        continue;
      }
      if (emojiAt.has(i)) {
        out.emoji += 1;
        add(i, base.defaultWeight);
        i = emojiAt.get(i);
        continue;
      }
      const cp = text.codePointAt(i);
      const w = weightOf(cp);
      if (w === base.scale) out.single += 1;
      else if (w === base.scale * 2) out.double += 1;
      else { out.other += 1; out.otherUnits += w / base.scale; }
      add(i, w);
      i += cp > 0xffff ? 2 : 1;
    }
    out.weighted = Math.ceil(out.units / base.scale);
    return out;
  }

  function analyze(rawText, limit) {
    limit = limit || LIMITS.standard;
    // parseTweet works on NFC text; show and cut that same text so indices line up.
    const text = (rawText || "").normalize("NFC");
    // Its length can be too high for newer emoji, so it only says whether the text is allowed at all.
    const parsed = tt.parseTweet(text, configFor(Infinity));
    const parts = breakdown(text, limit);
    const over = parts.weighted > limit;
    return {
      text,
      limit,
      weighted: parts.weighted,
      remaining: limit - parts.weighted,
      over,
      empty: text.length === 0,
      // X will not post text that is only spaces and line breaks.
      blank: text.length > 0 && text.trim().length === 0,
      // X will not post text containing U+FFFE, U+FEFF or U+FFFF (often an invisible BOM).
      invalid: INVALID.test(text),
      valid: parsed.valid && !over,
      // Index (UTF-16, in `text`) where the cut-off part starts, or -1 when it all fits.
      cutAt: over ? parts.cutAt : -1,
      ratio: Math.min(parts.weighted / limit, 1),
      parts,
    };
  }

  return { LIMITS, analyze, breakdown };
});
