// How the public page asks the lab: a sealed message in the letterbox, answered
// by the lab's own server. Same calls as the page inside the lab.
let ask;
(() => {
  "use strict";
  const C = SUBSIDY_CONFIG, PIECE = 150000, sep = C.letterboxUrl.includes("?") ? "&" : "?";
  const id = () => Seal.randomB64(24).replace(/\+/g, "-").replace(/\//g, "_");
  const token = id(), key = Seal.newBrowserKey();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let upload = null;                             // the chosen quote: {file, id, done}

  class Said extends Error {}                    // written for the person: shown as it is

  async function call(op, args) {
    const pair = await key, rid = id();
    const sealed = await Seal.seal(C.serverPublicKey,
      { v: 1, rid, at: Date.now(), reply_key: await Seal.publicRaw(pair), op, args });
    const put = await (await fetch(C.letterboxUrl, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ op: "put_in", blob: JSON.stringify(sealed) }),
    })).json();
    if (!put.ok) throw new Error("not accepted");
    const until = Date.now() + 120000;
    while (Date.now() < until) {
      const asked = Date.now();
      const got = await (await fetch(C.letterboxUrl + sep + "op=get_out&wait=20000&id=" + rid)).json();
      if (got.ok && got.found) {
        const reply = await Seal.open(pair.privateKey, JSON.parse(got.blob));
        if (reply.rid !== rid) throw new Error("another answer");
        if (!reply.ok) throw new Said(reply.error);
        return reply.data;
      }
      if (Date.now() - asked < 1500) await sleep(1500);
      const ping = await fetch(C.letterboxUrl + sep + "op=ping").then(r => r.json()).catch(() => ({}));
      if (ping.awake === false) throw new Said("The service is down at the moment. Please try again later");
    }
    throw new Said("No answer yet. Please try again in a minute");
  }

  async function b64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }

  // Every piece at once: the last one to arrive is told what the quote says.
  async function pieces(file, uid) {
    const of = Math.max(1, Math.ceil(file.size / PIECE));
    if (file.size > 3 * 1024 * 1024) return { bad: "Too large: up to 3 MB" };
    if (!file.size) return { bad: "Must be a PDF" };
    const all = await Promise.all(Array.from({ length: of }, async (_, n) =>
      call("piece", { upload: uid, n, of, name: file.name, data: await b64(file.slice(n * PIECE, (n + 1) * PIECE)) })));
    return all.find(x => !x.waiting) || {};
  }
  function sendFile(file) {
    const uid = id();
    upload = { file, id: uid, done: pieces(file, uid) };
    upload.done.catch(() => { if (upload && upload.id === uid) upload = null; });
    return upload.done;
  }

  ask = async (op, form) => {
    const file = form.get("quote_file");
    if (op === "quote") return sendFile(file);
    if (op === "check") return call("check", { quote_no: form.get("quote_no"), amount: form.get("amount") });
    const fields = {};
    for (const [k, v] of form) if (typeof v === "string") fields[k] = v;
    for (let turn = 0; ; turn++) {
      let uid = null;
      if (file && file.size) {
        if (turn || !upload || upload.file.name !== file.name || upload.file.size !== file.size ||
            upload.file.lastModified !== file.lastModified) sendFile(file);
        const mine = upload, got = await mine.done;
        if (got.bad) return { bad: { quote_file: got.bad } };
        uid = mine.id;
      }
      const reply = await call("send", { token, fields, upload: uid });
      if (!reply.again || turn) return reply.again ? { bad: { quote_file: "Choose the quote again" } } : reply;
    }
  };
})();
