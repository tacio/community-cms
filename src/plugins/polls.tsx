import {
  Action, Badge, Check, Empty, Field, Heading, PAGE_SIZE, Pager, Select, TextArea, UserError, When, Denied, audit, definePlugin, flash, found, must, mustLogin,
  notify, page, pageNumber, paged, readForm, time, type C, type Ctx,
} from "../plugin-api.ts";

interface Poll { id: number; question: string; details: string; multiple: number; results: "always" | "voted" | "closed"; members_only: number; closes_at: number | null; created_at: number; voters: number }
interface Option { id: number; label: string; votes: number; mine: number }

const SELECT = "SELECT p.*, (SELECT COUNT(DISTINCT user_id) FROM poll_votes v WHERE v.poll_id = p.id) AS voters FROM polls p";
const isOpen = (p: Poll) => p.closes_at === null || p.closes_at > Date.now();

async function load(c: C): Promise<[Poll, Option[]]> {
  const ctx = c.var.ctx;
  const p = found(await ctx.db.prepare(`${SELECT} WHERE p.id = ?`).bind(c.req.param("id")).first<Poll>());
  if (p.members_only && !ctx.user) throw new Denied("login");
  return [p, await options(ctx, p)];
}
const options = async (ctx: Ctx, p: Poll) => (await ctx.db.prepare(
  `SELECT o.id, o.label, COUNT(v.user_id) AS votes, COALESCE(MAX(v.user_id = ?), 0) AS mine FROM poll_options o LEFT JOIN poll_votes v ON v.option_id = o.id
   WHERE o.poll_id = ? GROUP BY o.id ORDER BY o.id`,
).bind(ctx.user?.id ?? 0, p.id).all<Option>()).results;

const Ballot = ({ ctx, poll: p, options: list }: { ctx: Ctx; poll: Poll; options: Option[] }) => {
  const voted = list.some((o) => o.mine), open = isOpen(p), canVote = open && ctx.user && ctx.can("polls.vote");
  const show = !open || p.results === "always" || (p.results === "voted" && voted);
  return (
    <>
      {show && (
        <ul class="results">{list.map((o) => {
          const share = p.voters ? Math.round((o.votes / p.voters) * 100) : 0;
          return <li><span>{o.label}{o.mine ? " ✓" : ""}</span><span class="meta">{share}% · {ctx.tn("{n} vote", "{n} votes", o.votes)}</span><meter min={0} max={100} value={share} aria-label={o.label}></meter></li>;
        })}</ul>
      )}
      {canVote && (
        <form method="post" action={`/polls/${p.id}`} class="stack">
          <fieldset><legend>{p.multiple ? ctx.t("Choose one or more") : ctx.t("Choose one")}</legend>
            {list.map((o) => <label class="check"><input type={p.multiple ? "checkbox" : "radio"} name="option" value={o.id} checked={Boolean(o.mine)} required={!p.multiple} /><span>{o.label}</span></label>)}</fieldset>
          <button>{voted ? ctx.t("Change vote") : ctx.t("Vote")}</button>
        </form>
      )}
      {open && !ctx.user && <p><a href={`/login?next=/polls/${p.id}`}>{ctx.t("Log in to vote")}</a></p>}
      <p class="meta">
        {ctx.tn("{n} person voted", "{n} people voted", p.voters)}
        {p.closes_at && <> · {open ? ctx.t("open until {date}", { date: time.dateTime(ctx, p.closes_at) }) : ctx.t("closed")}</>}
        {!show && <> · {p.results === "voted" ? ctx.t("results appear after you vote") : ctx.t("results appear when it closes")}</>}
      </p>
    </>
  );
};

export default definePlugin({
  id: "polls",
  name: "Polls",
  description: "Quick votes for members. Organizers see totals, never who voted for what.",
  permissions: [
    { key: "polls.manage", label: "Create polls", roles: ["editor"] },
    { key: "polls.vote", label: "Vote in polls", roles: ["member"] },
  ],
  migrations: [{
    id: "001",
    sql: [
      `CREATE TABLE polls (
        id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, details TEXT NOT NULL, multiple INTEGER NOT NULL,
        results TEXT NOT NULL, members_only INTEGER NOT NULL, closes_at INTEGER, created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE poll_options (id INTEGER PRIMARY KEY AUTOINCREMENT, poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE, label TEXT NOT NULL)`,
      `CREATE INDEX poll_options_poll ON poll_options(poll_id)`,
      `CREATE TABLE poll_votes (
        poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, option_id INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
        PRIMARY KEY (poll_id, user_id, option_id)
      ) WITHOUT ROWID`,
      `CREATE INDEX poll_votes_option ON poll_votes(option_id)`,
    ],
  }],
  nav: [{ href: "/polls", label: "Polls" }],

  routes(app) {
    app.get("/", async (c) => {
      const ctx = c.var.ctx, n = pageNumber(c);
      const { results } = await ctx.db.prepare(`${SELECT} WHERE p.members_only <= ? ORDER BY p.id DESC LIMIT ? OFFSET ?`).bind(ctx.user ? 1 : 0, PAGE_SIZE + 1, (n - 1) * PAGE_SIZE).all<Poll>();
      const { rows, more } = paged(results);
      return page(c, { title: ctx.t("Polls") }, (
        <div class="narrow">
          <Heading title={ctx.t("Polls")}>{ctx.can("polls.manage") && <a class="button" href="/polls/new">{ctx.t("New poll")}</a>}</Heading>
          {!rows.length && <Empty>{ctx.t("No polls yet.")}</Empty>}
          <ul class="list">{rows.map((p) => (
            <li><div><a href={`/polls/${p.id}`}>{p.question}</a><br /><span class="meta"><When ctx={ctx} at={p.created_at} only="date" /> · {ctx.tn("{n} person voted", "{n} people voted", p.voters)}</span></div>
              {isOpen(p) ? <Badge tone="good">{ctx.t("Open")}</Badge> : <Badge>{ctx.t("Closed")}</Badge>}</li>
          ))}</ul>
          <Pager ctx={ctx} page={n} more={more} />
        </div>
      ));
    });

    app.get("/new", (c) => {
      const ctx = c.var.ctx;
      must(ctx, "polls.manage");
      return page(c, { title: ctx.t("New poll") }, (
        <div class="narrow">
          <Heading title={ctx.t("New poll")} />
          <form method="post" class="stack">
            <Field label={ctx.t("Question")} name="question" required />
            <TextArea label={ctx.t("Details")} name="details" rows={2} help={ctx.t("Optional")} />
            <TextArea label={ctx.t("Options, one per line")} name="options" rows={5} required />
            <Check label={ctx.t("People can choose more than one")} name="multiple" />
            <Select label={ctx.t("Show results")} name="results" options={[["voted", ctx.t("After voting")], ["always", ctx.t("Always")], ["closed", ctx.t("When it closes")]]} />
            <Field label={ctx.t("Closes")} name="closes_at" type="datetime-local" help={ctx.t("Empty means you close it by hand.")} />
            <Select label={ctx.t("Who can see it")} name="members_only" options={[[1, ctx.t("Members")], [0, ctx.t("Everyone")]]} />
            <Check label={ctx.t("Notify all members")} name="notify" />
            <button>{ctx.t("Create poll")}</button>
          </form>
        </div>
      ));
    });
    app.post("/new", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "polls.manage");
      const f = await readForm(c);
      const question = f.str("question", { required: true });
      const labels = [...new Set(f.str("options", { max: 4000, required: true }).split("\n").map((s) => s.trim()).filter(Boolean))];
      if (labels.length < 2 || labels.length > 20) throw new UserError("Write between 2 and 20 different options.");
      const poll = await ctx.db.prepare("INSERT INTO polls (question, details, multiple, results, members_only, closes_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
        .bind(question, f.str("details", { max: 2000 }), Number(f.bool("multiple")), f.oneOf("results", ["voted", "always", "closed"]), Number(f.bool("members_only")), time.fromLocal(ctx.tz, f.str("closes_at")), Date.now())
        .first<{ id: number }>();
      await ctx.db.batch(labels.map((l) => ctx.db.prepare("INSERT INTO poll_options (poll_id, label) VALUES (?, ?)").bind(poll!.id, l.slice(0, 200))));
      await audit(ctx, "poll.create", question);
      if (f.bool("notify")) {
        const { results } = await ctx.db.prepare("SELECT id FROM users WHERE status = 'active'").all<{ id: number }>();
        await notify(ctx, results.map((r) => r.id), { text: "New poll: {question}", vars: { question }, url: `/polls/${poll!.id}`, email: true });
      }
      return c.redirect(`/polls/${poll!.id}`, 303);
    });

    app.get("/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx, [p, list] = await load(c);
      return page(c, { title: p.question }, (
        <div class="narrow">
          <p class="crumbs"><a href="/polls">{ctx.t("Polls")}</a></p>
          <Heading title={p.question} sub={p.details}>
            {ctx.can("polls.manage") && <>
              {isOpen(p) && <Action action={`/polls/${p.id}/close`} label={ctx.t("Close now")} confirm={ctx.t("Close this poll? Nobody can vote after that.")} />}
              <Action action={`/polls/${p.id}/delete`} label={ctx.t("Delete")} kind="danger" confirm={ctx.t("Delete this poll and its votes?")} />
            </>}
          </Heading>
          <Ballot ctx={ctx} poll={p} options={list} />
        </div>
      ));
    });
    app.post("/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx);
      must(ctx, "polls.vote");
      const [p, list] = await load(c);
      if (!isOpen(p)) throw new UserError("This poll is closed.");
      const chosen = (await readForm(c)).all("option").map(Number).filter((id) => list.some((o) => o.id === id));
      if (!chosen.length || (!p.multiple && chosen.length > 1)) throw new UserError("Choose an answer.");
      await ctx.db.batch([
        ctx.db.prepare("DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?").bind(p.id, user.id),
        ...chosen.map((o) => ctx.db.prepare("INSERT OR IGNORE INTO poll_votes (poll_id, user_id, option_id) VALUES (?, ?, ?)").bind(p.id, user.id, o)),
      ]);
      flash(c, ctx.t("Your vote is in."));
      return c.redirect(`/polls/${p.id}`, 303);
    });
    app.post("/:id{[0-9]+}/:action{close|delete}", async (c) => {
      const ctx = c.var.ctx, action = c.req.param("action");
      must(ctx, "polls.manage");
      const [p] = await load(c);
      await audit(ctx, `poll.${action}`, p.question);
      if (action === "close") {
        await ctx.db.prepare("UPDATE polls SET closes_at = ? WHERE id = ?").bind(Date.now(), p.id).run();
        return c.redirect(`/polls/${p.id}`, 303);
      }
      await ctx.db.prepare("DELETE FROM polls WHERE id = ?").bind(p.id).run();
      return c.redirect("/polls", 303);
    });
  },

  home: {
    column: "side",
    async render(ctx) {
      const p = await ctx.db.prepare(`${SELECT} WHERE p.members_only <= ? AND (p.closes_at IS NULL OR p.closes_at > ?) ORDER BY p.id DESC LIMIT 1`).bind(ctx.user ? 1 : 0, Date.now()).first<Poll>();
      if (!p) return null;
      return <section class="block panel"><h2><a href={`/polls/${p.id}`}>{p.question}</a></h2><Ballot ctx={ctx} poll={p} options={await options(ctx, p)} /></section>;
    },
  },
  on: {
    async "user.deleted"(ctx, { userId }) {
      await ctx.db.prepare("DELETE FROM poll_votes WHERE user_id = ?").bind(userId).run();
    },
  },
  locales: {
    "pt-BR": {
      "Polls": "Enquetes", "Quick votes for members. Organizers see totals, never who voted for what.": "Votações rápidas para membros. A organização vê os totais, nunca quem votou em quê.",
      "Create polls": "Criar enquetes", "Vote in polls": "Votar em enquetes", "{n} vote": "{n} voto", "{n} votes": "{n} votos", "Choose one or more": "Escolha uma ou mais", "Choose one": "Escolha uma",
      "Change vote": "Mudar voto", "Vote": "Votar", "Log in to vote": "Entre para votar", "{n} person voted": "{n} pessoa votou", "{n} people voted": "{n} pessoas votaram", "open until {date}": "aberta até {date}", "closed": "encerrada",
      "results appear after you vote": "o resultado aparece depois do seu voto", "results appear when it closes": "o resultado aparece no encerramento", "New poll": "Nova enquete", "No polls yet.": "Nenhuma enquete ainda.", "Open": "Aberta",
      "Question": "Pergunta", "Details": "Detalhes", "Options, one per line": "Opções, uma por linha", "People can choose more than one": "É possível escolher mais de uma", "Show results": "Mostrar resultado", "After voting": "Depois de votar",
      "Always": "Sempre", "When it closes": "No encerramento", "Closes": "Encerra em", "Empty means you close it by hand.": "Vazio significa que você encerra manualmente.", "Create poll": "Criar enquete",
      "Write between 2 and 20 different options.": "Escreva de 2 a 20 opções diferentes.", "New poll: {question}": "Nova enquete: {question}", "Close now": "Encerrar agora", "Close this poll? Nobody can vote after that.": "Encerrar esta enquete? Ninguém poderá votar depois disso.",
      "Delete this poll and its votes?": "Excluir esta enquete e os votos?", "This poll is closed.": "Esta enquete está encerrada.", "Your vote is in.": "Voto registrado.",
    },
  },
});
