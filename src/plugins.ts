import type { Plugin } from "./core/types.ts";
import contact from "./plugins/contact.tsx";
import events from "./plugins/events/index.tsx";
import forum from "./plugins/forum.tsx";
import library from "./plugins/library.tsx";
import members from "./plugins/members.tsx";
import news from "./plugins/news.tsx";
import pages from "./plugins/pages.tsx";
import polls from "./plugins/polls.tsx";

/** Every plugin in this site. The order here is the order of the menu and of the home page. */
export const plugins: Plugin[] = [pages, news, events, forum, polls, library, members, contact];
