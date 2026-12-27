// Stands in front of the site in one test, to look inside the instances that wait for the next request.
import { Buffer } from "node:buffer";
import site from "../worker/index.js";

export default {
  async fetch(request, ...rest) {
    const url = new URL(request.url);
    if (url.pathname !== "/find-in-memory") return site.fetch(request, ...rest);
    const memories = globalThis.idle.map((instance) => Buffer.from(instance.exports.memory.buffer));
    return Response.json({
      instances: memories.length,
      found: url.searchParams.getAll("text").filter((text) => memories.some((memory) => memory.includes(text))),
    });
  },
};
