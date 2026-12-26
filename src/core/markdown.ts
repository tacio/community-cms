import MarkdownIt from "markdown-it";

// `html: false` escapes any HTML in the source, and markdown-it refuses
// javascript:, vbscript: and data: links. Members' text is safe to show as is.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

const link = md.renderer.rules.link_open ?? ((tokens, i, options, _env, self) => self.renderToken(tokens, i, options));
md.renderer.rules.link_open = (tokens, i, options, env, self) => {
  const token = tokens[i]!;
  if (!/^[/#]/.test(String(token.attrGet("href") ?? ""))) token.attrSet("rel", "nofollow ugc noopener");
  return link(tokens, i, options, env, self);
};
const image = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, i, options, env, self) => {
  tokens[i]!.attrSet("loading", "lazy");
  return image(tokens, i, options, env, self);
};

export const markdown = (source: string): string => md.render(source);

/** Plain-text beginning of a Markdown text. */
export function excerpt(source: string, length = 180): string {
  const text = source.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[#>\-*\s]+/gm, "").replace(/[*_`~]/g, "").replace(/\s+/g, " ").trim();
  return text.length > length ? text.slice(0, length).replace(/\s+\S*$/, "") + "…" : text;
}
