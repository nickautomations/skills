"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const post = {
  id: "12345678901", query: "AI agents", text: "Untrusted <x>", isRepost: false,
  postUrl: "https://www.linkedin.com/feed/update/urn:li:activity:12345678901/",
  postedAt: null, commentCount: 7, reactionCount: null, hasArticle: false,
  hasPoll: false, hasDocument: false, scrapedAt: "2026-10-15",
};
const comment = {
  postId: post.id, postUrl: post.postUrl, itemType: "comment", commentId: "12345678902",
  isReply: false, isQuestion: true, rank: 1, totalReactions: 0, scrapedAt: post.scrapedAt,
  isPostAuthor: false, commentUrl: null, createdAt: null, text: "Can it make mistakes?",
  personName: "PRIVATE",
};
const idea = { sourceId: comment.commentId, question: "How often?", context: "<script>", assignment: "=1+1" };

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "content-brief-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "work"));
  const put = (name, value) => fs.writeFileSync(path.join(dir, "work", name + ".json"), JSON.stringify(value));
  put("posts", [post]);
  put("comments", [comment]);
  put("angles", { angles: [idea] });
  function call(step, expected = 0) {
    const args = step === "fetch" ? ["fetch.js", post.query, "--print-input"] : ["process.js", step, post.query];
    const result = spawnSync(process.execPath, [path.join(__dirname, "../scripts", args[0]), ...args.slice(1), "--dir", dir], { encoding: "utf8" });
    assert.equal(result.status, expected, result.stderr);
    return result.stdout;
  }
  return { put, call, get: name => fs.readFileSync(path.join(dir, name), "utf8") };
}

test("empty comments still support ideas from posts, empty search is a normal stop", t => {
  const { put, call, get } = setup(t);
  put("comments", []);
  put("angles", { angles: [{ ...idea, sourceId: post.id }] });
  call("render");
  assert.match(get("content-brief.html"), /posts alone/);
  put("posts", []);
  call("build", 5);
});

test("reject foreign rows, mismatched topics, unrelated threads and wrong Actors", t => {
  const { put, call } = setup(t);
  for (const row of [{ other: true }, { ...post, query: "elsewhere" }]) {
    put("posts", [post, row]);
    call("build", 6);
  }
  put("posts", [post]);
  for (const row of [{ other: true }, { ...comment, postId: "11111111111" }]) {
    put("comments", [comment, row]);
    call("render", 6);
  }
  put("comments", [comment]);
  put("comments.run", { actorId: "foreign" });
  call("render", 6);
});

test("duplicate rows collapse, output excludes author details and escapes markup and CSV formulas", t => {
  const { put, call, get } = setup(t);
  put("comments", [comment, comment]);
  call("build");
  assert.equal(JSON.parse(get("work/sources.json")).comments, 1);
  call("render");
  assert.match(get("ideas.csv"), /'=1\+1/);
  assert.match(get("content-brief.html"), /&lt;script&gt;/);
  assert.ok(get("ideas.csv").trimEnd().endsWith(post.postUrl + ","), "no comment URL means an empty cell");
  assert.doesNotMatch(get("ideas.csv") + get("content-brief.html"), /PRIVATE/);
  assert.match(call("fetch"), /Ready to build/);
});

test("stale or duplicate editorial references cannot render", t => {
  const { put, call } = setup(t);
  put("angles", { angles: [{ ...idea, sourceId: "stale" }] });
  call("render", 6);
  put("angles", { angles: [idea, { ...idea, question: "A second question?" }] });
  call("render", 6);
});

test("comments with URN IDs also retain their source links", t => {
  const { put, call, get } = setup(t);
  const urn = "urn:li:comment:(ugcPost:12345678999,12345678902)";
  put("comments", [{ ...comment, commentId: urn, commentUrl: post.postUrl + "?commentUrn=" + encodeURIComponent(urn) }]);
  put("angles", { angles: [{ ...idea, sourceId: urn }] });
  call("render");
  assert.match(get("ideas.csv"), /commentUrn=urn%3Ali/);
});

test("group posts are validated but excluded from the brief and comment search", t => {
  const { put, call, get } = setup(t);
  const group = { ...post, id: "12345678903", commentCount: 80,
    postUrl: "https://www.linkedin.com/feed/update/urn:li:groupPost:107434-12345678904" };
  put("posts", [group, post]);
  call("build");
  assert.deepEqual(JSON.parse(get("work/sources.json")).records.map(row => row.id), [post.id, comment.commentId]);
  put("posts", [group]);
  call("fetch", 5);
  for (const change of [
    { query: "unrelated" }, { commentCount: "bad" }, { postUrl: group.postUrl + "/unexpected" },
    { postUrl: group.postUrl.replace("107434-", "") }, { postUrl: post.postUrl },
  ]) {
    put("posts", [post, { ...group, ...change }]);
    call("fetch", 6);
  }
});
