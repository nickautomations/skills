"use strict";

const path = require("node:path");
const { parseArgs, EXIT, ScriptError, capUsd } = require("./apify.js");
const kit = require("./kit.js");

const actors = {
  posts: { id: "I7vLH8rddh9BdTX4d", name: "capable_cauldron/linkedin-post-search-scraper" },
  comments: { id: "HvxzgCgw3OKSrIgFq", name: "capable_cauldron/linkedin-post-comments-scraper" },
};

function options(argv, steps) {
  const { positional, flags } = parseArgs(argv, ["print-input"]);
  const step = steps && positional.shift();
  const topic = positional[0]?.trim().replace(/\s+/g, " ");
  if (positional.length !== 1 || !topic || topic.length < 2 || topic.length > 80 ||
      !/[\p{L}\p{N}]/u.test(topic) || (steps && !steps.includes(step)) ||
      Object.keys(flags).some(k => k !== "dir" && (steps || k !== "print-input"))) {
    throw new ScriptError(EXIT.USAGE, "Use " + (steps ? steps.join("|") + " " : "") +
      '"topic" [--dir folder]. The topic must have 2 to 80 characters.');
  }
  const slug = topic.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const dir = flags.dir || path.join("linkedin-content-brief", slug);
  return { step, topic, dir, work: path.join(dir, "work"), print: flags["print-input"] };
}

const id = v => typeof v === "string" && /^\d{10,25}$/.test(v);
const linkedIn = v => typeof v === "string" && /^https:\/\/(?:www\.)?linkedin\.com\/(?:posts|feed\/update)\//i.test(v);
// The fallback provider can return LinkedIn URNs instead of a bare numeric ID.
function commentNumber(value) {
  if (id(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/^urn:li:comment:\((?:activity|share|ugcPost):\d+,(\d{10,25})\)$/i)
    || value.match(/^urn:li:fsd_comment:\((\d{10,25}),urn:li:(?:activity|share|ugcPost):\d+\)$/i);
  return match?.[1] || null;
}

// Group links carry a different ID and cannot be resolved by the comments Actor.
const groupPost = /^https:\/\/(?:www\.)?linkedin\.com\/feed\/update\/urn:li:groupPost:\d+-\d{10,25}\/?$/i;

function postRef(url) {
  const match = url.match(/(?:urn:li:|[-/])(activity|share|ugcPost)[:-](\d{10,25})(?:[-/?]|$)/i);
  return match && { kind: match[1], id: match[2] };
}

const shapes = {
  posts: {
    query: kit.isString, id, postUrl: linkedIn, text: kit.isText, postedAt: kit.isText,
    reactionCount: kit.isCount, commentCount: kit.isCount, isRepost: kit.isBoolean,
    hasDocument: kit.isBoolean, hasArticle: kit.isBoolean, hasPoll: kit.isBoolean, scrapedAt: kit.isString,
  },
  comments: {
    itemType: kit.oneOf("comment"), commentId: commentNumber, postId: id, postUrl: linkedIn,
    commentUrl: v => v === null || linkedIn(v), text: kit.isText, createdAt: kit.isText,
    isReply: kit.oneOf(false), isPostAuthor: kit.isFlag, isQuestion: kit.isBoolean,
    rank: Number.isInteger, totalReactions: kit.isCount, scrapedAt: kit.isString,
  },
};

function plan(opts, key, input, amount) {
  const root = path.join(opts.work, key);
  return { key, input, actorId: actors[key].id, maxTotalChargeUsd: capUsd(amount),
    saveRowsTo: root + ".json", manifest: root + ".run.json" };
}

function search(opts) {
  return plan(opts, "posts", {
    searchQueries: [opts.topic], maxPostsPerQuery: 10, maxPosts: 10,
    maxPagesPerQuery: 2, postedWithin: "month", sortBy: "relevance",
  }, 10 * 0.003);
}

function threads(opts, posts) {
  const postUrls = posts.slice().sort((a, b) => b.commentCount - a.commentCount)
    .slice(0, 3).map(row => row.postUrl);
  return plan(opts, "comments", {
    postUrls, maxCommentsPerPost: 10, maxDatasetItems: postUrls.length * 10, includeReplies: false,
    excludeAuthorComments: true, includeReactions: false, sortOrder: "mostRelevant",
  }, postUrls.length * (0.01 + 10 * 0.0015));
}

function read({ key, input, saveRowsTo, manifest }) {
  const actor = actors[key];
  const runs = kit.lockManifest(manifest, actor);
  const rows = kit.readArray(saveRowsTo, "Run fetch.js first.");
  const posts = key === "posts";
  if (rows.length > (posts ? input.maxPosts : input.maxDatasetItems) ||
      runs.some(r => JSON.stringify(input) !== JSON.stringify(r.input))) {
    throw kit.schemaError(saveRowsTo, actor, ["Unexpected inputs or row count. Use a fresh --dir for another search."]);
  }
  kit.lockRows(rows, shapes[key], saveRowsTo, actor, (row, label) => {
    if (posts) {
      return row.query === input.searchQueries[0] && (groupPost.test(row.postUrl) || postRef(row.postUrl)?.id === row.id)
        ? [] : [label + " has an unrelated topic or post link."];
    }
    return input.postUrls.some(url => postRef(url)?.id === row.postId) && postRef(row.postUrl)?.id === row.postId &&
      (!row.commentUrl || row.commentUrl.includes(commentNumber(row.commentId)))
      ? [] : [label + " has an unrelated post or comment link."];
  });
  const seen = new Set();
  const distinct = rows.filter(row => {
    if (posts && groupPost.test(row.postUrl)) return false;
    const key = posts ? row.id : commentNumber(row.commentId);
    if (!row.text?.trim() || seen.has(key) || (posts ? row.isRepost : row.isPostAuthor)) return false;
    seen.add(key);
    return true;
  });
  if (posts && !distinct.length) throw new ScriptError(EXIT.EMPTY, "NO_ROWS: No supported original posts with text for this topic.");
  return distinct;
}

module.exports = { options, search, threads, read, postRef };
